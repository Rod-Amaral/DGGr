import { describe, expect, it } from 'vitest';
import { builtinSkin } from '../src/renderer/core/skins/builtins';
import { skinCss } from '../src/renderer/core/skins/css';
import { colorDefault, emptySkin } from '../src/renderer/core/skins/model';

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

describe.each(['paper-mint', 'blue-hour', 'plum-ink'])('%s', (id) => {
  const skin = builtinSkin(id)!;
  const color = (key: string) => skin.colors[key] ?? colorDefault(key);

  it('keeps chat text, names, links, menu labels and buttons readable', () => {
    const chatColors = ['text', 'name', 'link', 'link-visited', 'text-muted', 'text-faint', 'green'].map(color);
    for (const style of Object.values(skin.names.groups)) {
      if (style.color) chatColors.push(style.color);
      if (style.color2) chatColors.push(style.color2);
    }
    const backgrounds = ['bg', 'historical-bg', 'highlight-bg', 'whisper-bg', 'bg-panel', 'bg-hover'].map(color);
    if (id === 'paper-mint') {
      // The optional 14% black tag tint makes the darkest tagged row on Paper Mint.
      const base = color('bg');
      const channel = (start: number) => Math.round(parseInt(base.slice(start, start + 2), 16) * 0.86);
      backgrounds.push(`#${[1, 3, 5].map((start) => channel(start).toString(16).padStart(2, '0')).join('')}`);
    }
    for (const background of backgrounds) {
      for (const fg of chatColors) {
        expect(contrast(fg, background), `${fg} on ${background}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast(color('text-muted'), color('bg-panel'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color('on-accent'), color('accent-strong'))).toBeGreaterThanOrEqual(4.5);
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
