// Quiet, accent-led alternatives to the illustrated and animated built-ins.
import { emptySkin, type NameStyle, type Skin } from './model';

function accentSkin(id: string, name: string, colors: Skin['colors']): Skin {
  const skin = emptySkin(id, name);
  skin.author = 'DGGr';
  skin.colors = colors;
  skin.text.font = 'system';
  skin.text.radius = 12;
  return skin;
}

function paperMint(): Skin {
  const skin = accentSkin('paper-mint', 'Paper Mint', {
    bg: '#faf9f3',
    'bg-raised': '#f2f2e9',
    'bg-panel': '#fffef9',
    'bg-hover': '#e3ede5',
    'bg-input': '#ffffff',
    'historical-bg': '#f0f2e9',
    text: '#263a32',
    name: '#255545',
    'text-strong': '#162b22',
    'text-muted': '#4c5f56',
    'text-faint': '#526054',
    border: '#cad4c8',
    'border-strong': '#99aba1',
    scrollbar: '#90a99b',
    accent: '#187058',
    'accent-strong': '#17624e',
    'on-accent': '#ffffff',
    link: '#14624e',
    'link-visited': '#694577',
    green: '#39632e',
    'highlight-bg': '#ddefe0',
    'highlight-bar': '#187058',
    'whisper-bg': '#eee8f1',
    'info-text': '#3c5868',
    'command-text': '#654477',
    'error-text': '#963943',
    danger: '#aa283b',
    warn: '#855214',
    nsfw: '#b7253c',
    nsfl: '#8b6900',
    spoiler: '#62489f',
  });
  // Many flair colours are meant for a dark chat. Give the tiers ink colours on paper.
  skin.names.everyone = ink(skin.colors.name!);
  skin.names.groups = {
    tier1: ink('#235f48'),
    tier2: ink('#824b22'),
    tier3: ink('#674786'),
    tier4: ink('#235f85'),
    tier5: { ...ink('#863b64'), color2: '#594494', effect: 'gradient' },
    mods: ink('#8c3839'),
  };
  return skin;
}

function blueHour(): Skin {
  const skin = accentSkin('blue-hour', 'Blue Hour', {
    bg: '#111b29',
    'bg-raised': '#172335',
    'bg-panel': '#1b293b',
    'bg-hover': '#273950',
    'bg-input': '#101925',
    'historical-bg': '#142030',
    text: '#e0e7ef',
    name: '#c6def7',
    'text-strong': '#f6f8ff',
    'text-muted': '#b2c1d3',
    'text-faint': '#99aabe',
    border: '#35465b',
    'border-strong': '#536981',
    scrollbar: '#52687d',
    accent: '#8dc3ff',
    'accent-strong': '#8bbafb',
    'on-accent': '#102033',
    link: '#a6d5ff',
    'link-visited': '#c5b7ef',
    green: '#a1d8bd',
    'highlight-bg': '#24394e',
    'highlight-bar': '#8dc3ff',
    'whisper-bg': '#292c41',
  });
  skin.background = { ...skin.background, kind: 'texture', texture: 'dots', textureColor: '#8dc3ff', opacity: 9 };
  return skin;
}

function plumInk(): Skin {
  const skin = accentSkin('plum-ink', 'Plum Ink', {
    bg: '#211c24',
    'bg-raised': '#28222c',
    'bg-panel': '#2e2632',
    'bg-hover': '#413647',
    'bg-input': '#1c181f',
    'historical-bg': '#28212b',
    text: '#eae2e9',
    name: '#ecdaf5',
    'text-strong': '#fff7fb',
    'text-muted': '#cbbdc9',
    'text-faint': '#b09fab',
    border: '#493b4a',
    'border-strong': '#68556a',
    scrollbar: '#705d72',
    accent: '#dbaff1',
    'accent-strong': '#cc9fdf',
    'on-accent': '#2a1633',
    link: '#e2bcf7',
    'link-visited': '#edbdd0',
    green: '#b3d2a5',
    'highlight-bg': '#413047',
    'highlight-bar': '#dbaff1',
    'whisper-bg': '#392a36',
  });
  skin.text.font = 'rounded';
  skin.motion.menu = 'fade';
  return skin;
}

function ink(color: string): NameStyle {
  return { color, color2: null, effect: 'none', halo: null };
}

const light = {
  text: '#27303d',
  'text-strong': '#19222d',
  'text-muted': '#495260',
  'text-faint': '#505965',
  'on-accent': '#ffffff',
  'link-visited': '#624278',
  green: '#365f32',
  'info-text': '#375575',
  'command-text': '#624278',
  'error-text': '#922b3b',
  danger: '#a32f3e',
  warn: '#704714',
  nsfw: '#af283a',
  nsfl: '#80670a',
  spoiler: '#68469a',
};

const dark = {
  text: '#e4e7ee',
  'text-strong': '#f9fafc',
  'text-muted': '#bcc5d3',
  'text-faint': '#b1bbc9',
  'on-accent': '#151a22',
  'link-visited': '#d3b7ef',
  green: '#a9d29e',
  'info-text': '#b2cceb',
  'command-text': '#dfc3f9',
  'error-text': '#ffabb2',
  danger: '#f88d98',
  warn: '#f6c481',
  nsfw: '#ff919e',
  nsfl: '#eed878',
  spoiler: '#c7b2fc',
};

type AccentPreset = [id: string, name: string, background: string, accent: string];

const lightPresets: AccentPreset[] = [
  ['mist-blue', 'Mist Blue', '#f2f6fc', '#22539e'],
  ['sea-glass', 'Sea Glass', '#eff8f4', '#14664f'],
  ['soft-gold', 'Soft Gold', '#fcf6e9', '#77540a'],
  ['rose-paper', 'Rose Paper', '#fbf2f6', '#963761'],
  ['apricot-cream', 'Apricot Cream', '#fcf3e9', '#8d3a18'],
  ['lilac-mist', 'Lilac Mist', '#f6f1fb', '#6e409f'],
];

const darkPresets: AccentPreset[] = [
  ['cobalt-night', 'Cobalt Night', '#11192c', '#9abbff'],
  ['deep-teal', 'Deep Teal', '#0f2221', '#79dbb9'],
  ['honey-night', 'Honey Night', '#282217', '#f5cf78'],
  ['dusky-rose', 'Dusky Rose', '#271920', '#f6adca'],
  ['fired-clay', 'Fired Clay', '#2e1d16', '#ffa578'],
  ['violet-dusk', 'Violet Dusk', '#231a32', '#d6b1ff'],
];

/** Keep generated tints as opaque hex so the skin editor and export format can use them. */
function tint(base: string, color: string, weight: number): string {
  const channels = [1, 3, 5].map((start) => {
    const from = parseInt(base.slice(start, start + 2), 16);
    const to = parseInt(color.slice(start, start + 2), 16);
    return Math.round(from + (to - from) * weight)
      .toString(16)
      .padStart(2, '0');
  });
  return '#' + channels.join('');
}

function colorPreset([id, name, bg, accent]: AccentPreset, mode: 'light' | 'dark'): Skin {
  const palette = mode === 'light' ? light : dark;
  const panel = tint(bg, '#ffffff', mode === 'light' ? 0.75 : 0.06);
  const skin = accentSkin(id, name, {
    ...palette,
    bg,
    'bg-raised': tint(bg, accent, 0.05),
    'bg-panel': panel,
    'bg-hover': tint(panel, accent, 0.15),
    'bg-input': tint(bg, palette['on-accent'], 0.8),
    'historical-bg': tint(bg, accent, 0.04),
    name: tint(palette['text-strong'], accent, 0.25),
    border: tint(panel, palette.text, 0.16),
    'border-strong': tint(panel, palette.text, 0.43),
    scrollbar: tint(panel, accent, 0.5),
    accent,
    'accent-strong': tint(accent, palette['on-accent'], 0.05),
    link: accent,
    'highlight-bg': tint(bg, accent, 0.14),
    'highlight-bar': accent,
    'whisper-bg': tint(bg, palette['link-visited'], 0.11),
  });
  // Use readable tier and role colours on both paper and tinted dark surfaces.
  skin.names.everyone = ink(skin.colors.name!);
  skin.names.groups = {
    tier1: ink(palette.green),
    tier2: ink(palette.warn),
    tier3: ink(palette['command-text']),
    tier4: ink(palette['info-text']),
    tier5: { ...ink(mode === 'light' ? '#793c69' : '#f6abd7'), color2: palette['info-text'], effect: 'gradient' },
    mods: ink(palette['error-text']),
  };
  return skin;
}

export const ACCENT_SKINS: readonly Skin[] = [
  paperMint(),
  blueHour(),
  plumInk(),
  ...lightPresets.map((preset) => colorPreset(preset, 'light')),
  ...darkPresets.map((preset) => colorPreset(preset, 'dark')),
];
