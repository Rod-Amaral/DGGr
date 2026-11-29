// Quiet, accent-led alternatives to the illustrated and animated built-ins.
import { emptySkin, type Skin } from './model';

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
  const ink = (color: string) => ({ color, color2: null, effect: 'none' as const, halo: null });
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

export const ACCENT_SKINS: readonly Skin[] = [paperMint(), blueHour(), plumInk()];
