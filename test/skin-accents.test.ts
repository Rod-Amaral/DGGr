import { describe, expect, it } from 'vitest';
import { BUILTIN_SKINS, builtinSkin } from '../src/renderer/core/skins/builtins';
import { skinCss } from '../src/renderer/core/skins/css';
import { colorDefault, emptySkin, parseSkinText, serializeSkin } from '../src/renderer/core/skins/model';
import chatGptSkins from './fixtures/chatgpt-skins.json';

/** WCAG contrast ratio for the opaque sRGB colours used by these presets. */
function contrast(foreground: string, background: string): number {
  function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const s = parseInt(hex.slice(i, i + 2), 16) / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const accents = { 'paper-mint': 'light', 'blue-hour': 'dark', 'plum-ink': 'dark', ...chatGptSkins };

it('registers each accent skin with a unique ID, display name, background and accent', () => {
  const skins = BUILTIN_SKINS.filter((skin) => Object.hasOwn(accents, skin.id));
  expect(skins.map((skin) => skin.id).sort()).toEqual(Object.keys(accents).sort());
  for (const values of [
    skins.map((skin) => skin.name),
    ...['bg', 'accent'].map((key) => skins.map((s) => s.colors[key])),
  ]) {
    expect(new Set(values).size).toBe(skins.length);
  }
});

describe.each(Object.entries(accents))('%s', (id, scheme) => {
  const skin = builtinSkin(id)!;
  const color = (key: string) => skin.colors[key] ?? colorDefault(key);

  it('keeps its data and native control scheme through export and import', () => {
    expect(parseSkinText(serializeSkin(skin))).toEqual({ ok: true, skin, dropped: [] });
    expect(skinCss(skin).includes('color-scheme: light')).toBe(scheme === 'light');
  });

  it('keeps chat text, names, links, menu labels and buttons readable', () => {
    const chatColors = ['text', 'name', 'link', 'link-visited', 'text-muted', 'text-faint', 'green'].map(color);
    for (const style of Object.values(skin.names.groups)) {
      if (style.color) chatColors.push(style.color);
      if (style.color2) chatColors.push(style.color2);
    }
    const backgrounds = ['bg', 'historical-bg', 'highlight-bg', 'whisper-bg', 'bg-panel', 'bg-hover'].map(color);
    if (scheme === 'light') {
      // The optional 14% black tag tint makes the darkest tagged row on a light skin.
      const base = color('bg');
      const channel = (start: number) => Math.round(parseInt(base.slice(start, start + 2), 16) * 0.86);
      backgrounds.push(`#${[1, 3, 5].map((start) => channel(start).toString(16).padStart(2, '0')).join('')}`);
    }
    for (const background of backgrounds) {
      const failures = chatColors.filter((foreground) => contrast(foreground, background) < 4.5);
      expect(failures, `low-contrast foregrounds on ${background}`).toEqual([]);
    }
    for (const button of ['accent', 'accent-strong']) {
      expect(contrast(color('on-accent'), color(button)), `button label on ${button}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

it('uses light native controls for a light panel, including in copies with a different ID', () => {
  const copy = emptySkin('skin-test', 'Copy');
  copy.colors = { ...builtinSkin('paper-mint')!.colors };
  expect(skinCss(copy)).toContain('color-scheme: light');
  for (const panel of ['#fff', '#ffff', '#ffffff', '#ffffffff']) {
    copy.colors['bg-panel'] = panel;
    expect(skinCss(copy)).toContain('color-scheme: light');
  }
  for (const panel of ['#fff0', '#ffffff00', builtinSkin('blue-hour')!.colors['bg-panel']]) {
    copy.colors['bg-panel'] = panel;
    expect(skinCss(copy)).not.toContain('color-scheme: light');
  }
});
