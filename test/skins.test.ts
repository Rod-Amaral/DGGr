import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_SKINS, builtinSkin } from '../src/renderer/core/skins/builtins';
import { emoteTintMatrix, skinCss } from '../src/renderer/core/skins/css';
import chatGptSkins from './fixtures/chatgpt-skins.json';
import {
  bytesToDataUrl,
  cleanText,
  color,
  COLORS,
  emptySkin,
  imageDataUrl,
  newSkinId,
  parseSkin,
  parseSkinText,
  serializeSkin,
  type Skin,
  toRgbHex,
  uniqueName,
} from '../src/renderer/core/skins/model';
import { MAX_IMAGE_BYTES, skinFileName, sniffImageMime } from '../src/shared/skin-files';
import { loadPrefs } from '../src/android/prefs';

const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (size = 64) => Uint8Array.from({ length: size }, (_, i) => PNG_HEAD[i] ?? 0);
const pngUrl = (size = 64) => (bytesToDataUrl(png(size), 'background') as { url: string }).url;

describe('skin colours', () => {
  it('match the app stylesheet’s own values', () => {
    const css = readFileSync(join(__dirname, '../src/renderer/styles/app.css'), 'utf8');
    const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
    for (const c of COLORS) {
      const m = new RegExp(`--${c.key}:\\s*(#[0-9a-f]+);`, 'i').exec(root);
      expect(m?.[1]?.toLowerCase(), c.key).toBe(c.def);
    }
  });

  it('accepts hex colours only', () => {
    expect(color('#ABC')).toBe('#abc');
    expect(color(' #112233cc ')).toBe('#112233cc');
    for (const bad of ['red', '#12', '#1234567', 'rgb(0,0,0)', '#fff;}', 'url(x)', 3]) expect(color(bad)).toBeNull();
    expect(toRgbHex('#abc')).toBe('#aabbcc');
    expect(toRgbHex('#11223344')).toBe('#112233');
  });
});

describe('images in skins', () => {
  it('identifies image types by their bytes', () => {
    expect(sniffImageMime(png())).toBe('image/png');
    expect(sniffImageMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageMime(new TextEncoder().encode('GIF89a'))).toBe('image/gif');
    expect(sniffImageMime(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffImageMime(new TextEncoder().encode('<svg onload=alert(1)>'))).toBeNull();
  });

  it('only takes data: URLs whose bytes match their type, within the size limit', () => {
    expect(imageDataUrl(pngUrl(), 'icon')).toBe(pngUrl());
    expect(imageDataUrl(pngUrl().replace('image/png', 'image/gif'), 'icon')).toBeNull();
    expect(imageDataUrl('data:image/svg+xml;base64,PHN2Zz4=', 'icon')).toBeNull();
    expect(imageDataUrl('https://example.com/a.png', 'icon')).toBeNull();
    expect(imageDataUrl(`${pngUrl()}")`, 'icon')).toBeNull();
    const big = pngUrl(MAX_IMAGE_BYTES.icon + 1);
    expect(imageDataUrl(big, 'icon')).toBeNull();
    expect(imageDataUrl(big, 'background')).toBe(big);
    expect(bytesToDataUrl(new TextEncoder().encode('not an image'), 'icon')).toHaveProperty('error');
  });
});

describe('parseSkin', () => {
  it('rejects files that aren’t skins', () => {
    expect(parseSkinText('nope').ok).toBe(false);
    expect(parseSkin({ name: 'x' }).ok).toBe(false);
    expect(parseSkin([]).ok).toBe(false);
  });

  it('round-trips the built-in skins unchanged', () => {
    for (const skin of BUILTIN_SKINS) {
      const parsed = parseSkinText(serializeSkin(skin));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.dropped).toEqual([]);
        expect(parsed.skin).toEqual(skin);
      }
    }
  });

  it('drops bad values and keeps the good ones', () => {
    const r = parseSkin({
      format: 'dggr-skin',
      version: 99,
      id: '../../evil',
      name: '  Mine\u0000\u202e  ',
      colors: { bg: '#000', text: 'red', nope: '#fff' },
      background: { kind: 'image', image: 'https://example.com/a.png', opacity: 500, blur: -3, rainSpeed: 'warp' },
      names: {
        everyone: { color: '#fff', effect: 'rainbow' },
        groups: { tier5: { effect: 'rainbow', halo: '#ffffffb3' }, tier9: { color: '#fff' } },
        self: { color: 'blue' },
        users: { 'bad"]{}': { color: '#fff' }, Good_Nick: { effect: 'glow' }, ok_nick: {} },
      },
      icons: { smile: { image: pngUrl(), tint: 'yes' }, notanicon: { image: pngUrl() } },
      text: { font: 'mono', size: 3, radius: 'x' },
      motion: { message: 'explode', menu: 'scale', respectReducedMotion: 0 },
      emotes: [
        { prefix: 'Good', image: pngUrl(), width: 500, height: 1 },
        { prefix: 'Good', image: pngUrl() },
        { prefix: 'has space', image: pngUrl() },
      ],
      extra: 'ignored',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = r.skin;
    expect(s.id).toBe('');
    expect(s.name).toBe('Mine');
    expect(s.colors).toEqual({ bg: '#000' });
    expect(s.background.kind).toBe('none');
    expect(s.background.image).toBeNull();
    expect(s.background.opacity).toBe(100);
    expect(s.background.blur).toBe(0);
    expect(s.background.rainSpeed).toBe('normal');
    expect(s.names.everyone).toEqual({ color: '#fff', color2: null, effect: 'rainbow', halo: null });
    expect(s.names.self).toBeNull();
    expect(Object.keys(s.names.users)).toEqual(['good_nick']);
    expect(s.names.groups).toEqual({ tier5: { color: null, color2: null, effect: 'rainbow', halo: '#ffffffb3' } });
    expect(s.icons).toEqual({ smile: { image: pngUrl(), tint: false } });
    expect(s.text).toEqual({ font: 'mono', size: 11, radius: 6, emotesAsText: null, emoteTint: null });
    expect(s.motion).toEqual({ message: 'none', menu: 'scale', respectReducedMotion: true });
    expect(s.emotes).toEqual([{ prefix: 'Good', image: pngUrl(), width: 112, height: 8 }]);
    expect(r.dropped.length).toBeGreaterThanOrEqual(7);
    expect('extra' in s).toBe(false);
  });
});

describe('skinCss', () => {
  it('is empty for the Default skin (the app as it is)', () => {
    expect(skinCss(emptySkin('x', 'x'))).toBe('');
    expect(skinCss(builtinSkin('default')!)).toBe('');
  });

  it('turns Matrix into colour variables, a font, name styles, rain and animations', () => {
    const css = skinCss(builtinSkin('matrix')!);
    expect(css).toContain('--bg: #000000');
    expect(css).toContain('--font: ');
    expect(css).toContain('--radius: 0px');
    expect(css).toContain(':is(.msg-chat, .user-entry) > .user,');
    expect(css).toContain('#skin-bg .skin-rain');
    expect(css).toContain('@keyframes dggr-msg-typein');
    expect(css).toContain('prefers-reduced-motion');
  });

  it('styles Matrix names by subscriber tier, moderators, Destiny and MrMouton', () => {
    const css = skinCss(builtinSkin('matrix')!);
    const rule = (sel: string) => {
      const i = css.indexOf(sel);
      return i < 0 ? '' : css.slice(i, css.indexOf('}', i));
    };
    expect(rule('[data-name-key="everyone"]')).toContain('color: #1fae4b');
    expect(rule('.user.flair13')).toContain('color: #5dff8f');
    expect(rule('.user.flair1,')).toContain('color: #ff9a1f');
    expect(rule('.user.flair3,')).toContain('dggr-name-breathe');
    expect(rule('.user.flair42')).toMatch(/dggr-name-slide[\s\S]*drop-shadow\(0 0 1.5px #ffffff73\)/);
    expect(rule('.moderator > .user')).toContain('--dggr-c2: #ffffff');
    expect(rule('[data-username="destiny"]')).toContain('--dggr-c2: #e0141e');
    expect(rule('[data-username="mrmouton"]')).toMatch(/color: #ffc531[\s\S]*drop-shadow\(0 0 1.5px #ffd97099\)/);
    // Later rules win: tiers < moderators < chosen people.
    expect(css.indexOf('.moderator > .user')).toBeGreaterThan(css.indexOf('.user.flair42'));
    expect(css.indexOf('[data-username="destiny"]')).toBeGreaterThan(css.indexOf('.moderator > .user'));
    expect(css).toContain('@keyframes dggr-name-breathe');
  });

  it('draws the CRT screen: tube glow, text glow, scanlines, tube edge, and stops moving on reduced motion', () => {
    const css = skinCss(builtinSkin('crt')!);
    expect(css).toContain('#skin-fx {\n  display: block');
    expect(css).toMatch(/#skin-fx::before \{\n  background: repeating-linear-gradient\(180deg, rgba\(0, 0, 0, 0.27\)/);
    expect(css).toContain('#skin-fx::after');
    expect(css).toMatch(/#app \{\n  text-shadow: 0 0 2.8px color-mix\(in srgb, currentColor 42%, transparent\)/);
    expect(css).toContain('@keyframes dggr-crt-roll');
    expect(css).toContain('@keyframes dggr-crt-flicker');
    expect(css).toMatch(/prefers-reduced-motion[\s\S]*#skin-fx::before \{ animation: none/);
    expect(css).toContain('0 0 0 40px rgba(0, 0, 0, 0.6)');
    expect(skinCss(builtinSkin('matrix')!)).not.toContain('#skin-fx {');
    expect(css.split('{').length).toBe(css.split('}').length);
  });

  it('turns off every CRT effect at zero strength, including glow on tinted emotes', () => {
    const skin = structuredClone(builtinSkin('crt-real')!);
    skin.background.opacity = 0;
    const off = skinCss(skin);
    skin.background.kind = 'none';
    expect(off).toBe(skinCss(skin));
    expect(off).toContain('filter: url(#dggr-emote-tint) !important');
  });

  it('reduces motion on styled names and keeps a solid starting colour for slow pulses', () => {
    const skin = emptySkin('motion', 'Motion');
    skin.names.groups.tier3 = { color: '#7043bc', color2: '#bd79f4', effect: 'breathe', halo: null };
    const css = skinCss(skin);
    const media = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    // The #app anchor beats the specificity of group and individual name rules,
    // including the editor preview's attribute selector.
    expect(media).toMatch(
      /#app :is\(\.msg-chat, \.user-entry\) > \.user, #app \.skin-name-preview[\s\S]*animation: none !important/,
    );
    expect(css).toMatch(/--dggr-c1: #7043bc;[\s\S]*--dggr-c: var\(--dggr-c1\);/);
    skin.motion.respectReducedMotion = false;
    expect(skinCss(skin)).not.toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('tints emotes and flairs through the SVG filter, glowing on a CRT screen', () => {
    const real = skinCss(builtinSkin('crt-real')!);
    expect(real).toMatch(/#app \.emote, #app \.flair \{\n  filter: url\(#dggr-emote-tint\) drop-shadow\(/);
    const plain = emptySkin('x', 'x');
    plain.text.emoteTint = '#ffb000';
    expect(skinCss(plain)).toContain('filter: url(#dggr-emote-tint) !important');
    expect(skinCss(builtinSkin('crt')!)).not.toContain('dggr-emote-tint');
    // Black stays black, white becomes the tint (×1.3 lift), alpha kept.
    expect(emoteTintMatrix('#ffffff')).toBe(
      '0.2764 0.9298 0.0939 0 0  0.2764 0.9298 0.0939 0 0  0.2764 0.9298 0.0939 0 0  0 0 0 1 0',
    );
    expect(emoteTintMatrix('#ff0000').split('  ').slice(1, 3)).toEqual(['0 0 0 0 0', '0 0 0 0 0']);
    // Only a checked colour reaches the skin.
    const parsed = parseSkin({ format: 'dggr-skin', text: { emoteTint: 'red; } *{' } });
    expect(parsed.ok && parsed.skin.text.emoteTint).toBeNull();
    expect(parsed.ok && parsed.dropped).toContain('emote tint');
  });

  it('only ever writes checked values', () => {
    const skin = emptySkin('x', 'Evil } * { display: none');
    skin.names.users['good_nick'] = { color: '#ff00ff', color2: '#00ff00', effect: 'gradient', halo: null };
    skin.icons.smile = { image: pngUrl(), tint: true };
    skin.background = { ...skin.background, kind: 'image', image: pngUrl(), blur: 4 };
    const css = skinCss(skin);
    expect(css).toContain(':is(.msg-chat, .user-entry)[data-username="good_nick"] > .user');
    expect(css).toContain('mask: url("data:image/png;base64,');
    expect(css).not.toContain('Evil');
    // Without images (the start-up cache).
    expect(skinCss(skin, { images: false })).not.toContain('data:image');
    // Balanced braces: nothing can close a rule early.
    expect(css.split('{').length).toBe(css.split('}').length);
  });
});

describe('built-in skins', () => {
  const ids = BUILTIN_SKINS.map((s) => s.id);

  it('has Default, the Matrix variants, the CRT screens, Kasane Teto and the accent skins', () => {
    expect(ids).toEqual([
      'default',
      'matrix',
      'matrix-orange',
      'matrix-blue',
      'matrix-red',
      'matrix-pink',
      'crt',
      'crt-orange',
      'crt-real',
      'crt-orange-real',
      'teto',
      'paper-mint',
      'blue-hour',
      'plum-ink',
      ...Object.keys(chatGptSkins),
    ]);
  });

  it('gives each Matrix variant its own hue, with name colours that stand out from it', () => {
    const accent = (id: string) => builtinSkin(id)!.colors.accent;
    expect(new Set(ids.filter((i) => i.startsWith('matrix')).map(accent)).size).toBe(5);
    // Orange tier 2 would vanish on the orange and red variants.
    expect(builtinSkin('matrix-orange')!.names.groups.tier2!.color).not.toBe('#ff9a1f');
    expect(builtinSkin('matrix-red')!.names.groups.tier2!.color).not.toBe('#ff9a1f');
    // Orange Matrix: cyan tier 2, green tier 3, purple slow-pulse tier 4.
    const orange = builtinSkin('matrix-orange')!.names.groups;
    expect([orange.tier2!.color, orange.tier3!.color, orange.tier4!.effect]).toEqual(['#1ff2ea', '#43e06b', 'breathe']);
    // Destiny gets a glow on red, where deep red would blend in.
    expect(builtinSkin('matrix-red')!.names.users.destiny!.halo).not.toBeNull();
    for (const id of ids.filter((i) => i.startsWith('matrix'))) {
      const s = builtinSkin(id)!;
      expect(s.background.kind, id).toBe('rain');
      expect(s.background.rainColor, id).toBe(s.colors.accent);
      expect(s.names.groups.tier5!.effect, id).toBe('rainbow');
      expect(s.names.groups.mods!.effect, id).toBe('breathe');
    }
  });

  it('makes the CRT skins green or amber screens; the Real ones with one-colour names and tinted emotes', () => {
    const hue = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      return r! > g! ? 'amber' : g! > r! && g! > b! ? 'green' : 'other';
    };
    for (const [id, name, want] of [
      ['crt', 'CRT Monitor', 'green'],
      ['crt-orange', 'Orange CRT', 'amber'],
      ['crt-real', 'CRT Monitor - Real', 'green'],
      ['crt-orange-real', 'Orange CRT - Real', 'amber'],
    ] as const) {
      const s = builtinSkin(id)!;
      expect(s.name).toBe(name);
      expect(s.background.kind).toBe('crt');
      expect(s.text.font).toBe('mono');
      for (const key of ['bg', 'text', 'accent', 'link', 'border'])
        expect(hue(s.colors[key]!), `${id} ${key}`).toBe(want);
      if (!id.endsWith('-real')) {
        // Name colours as on Matrix / Orange Matrix, emotes in colour.
        const matrix = builtinSkin(id === 'crt' ? 'matrix' : 'matrix-orange')!;
        expect(s.names).toEqual(matrix.names);
        expect(s.names).not.toBe(matrix.names);
        expect(s.text.emoteTint).toBeNull();
        continue;
      }
      expect(s.text.emoteTint).toBe(s.colors.accent);
      // Monochrome names: every tier, moderators and Destiny in the screen's own hue.
      const styles = [s.names.everyone!, ...Object.values(s.names.groups), ...Object.values(s.names.users)];
      for (const st of styles) expect(hue(st.color!), `${id} ${st.color}`).toBe(want);
      // Each tier still looks different from the others.
      const groups = Object.values(s.names.groups).map((g) => `${g.color}${g.effect}`);
      expect(new Set(groups).size).toBe(groups.length);
    }
    expect(builtinSkin('crt-orange-real')!.names.groups.tier5!.halo).toMatch(/^#[0-9a-f]{6}99$/);
  });

  it('shows the official Teto illustration from kasaneteto.jp, by name only', () => {
    const teto = builtinSkin('teto')!;
    expect(teto.background).toMatchObject({ kind: 'image', image: 'asset:teto-sv2' });
    expect(teto.icons.smile?.image).toMatch(/^data:image\/png;base64,/);
    expect(teto.icons.users?.image).toMatch(/^data:image\/png;base64,/);
    expect(skinCss(teto)).toContain(
      'url("https://kasaneteto.jp/assets/download/illust-logo/official_illust_teto_sv2.png")',
    );
    // Skin files can name the asset, but never bring their own URL or an unknown asset.
    const bg = (image: string) =>
      (
        parseSkin({ format: 'dggr-skin', background: { kind: 'image', image } }) as {
          skin: { background: { image: unknown } };
        }
      ).skin.background.image;
    expect(bg('asset:teto-sv2')).toBe('asset:teto-sv2');
    expect(bg('asset:toString')).toBeNull();
    expect(bg('asset:../x')).toBeNull();
    expect(bg('https://kasaneteto.jp/assets/download/illust-logo/official_illust_teto_sv2.png')).toBeNull();
  });
});

describe('skin helpers', () => {
  it('makes safe file names', () => {
    expect(skinFileName('My skin')).toBe('My skin.dggr-skin.json');
    expect(skinFileName('../../etc/passwd')).toBe('etcpasswd.dggr-skin.json');
    expect(skinFileName('<>:"|?*')).toBe('skin.dggr-skin.json');
  });

  it('keeps the suggested export name intact when a platform checks it again', () => {
    const name = skinFileName('Forest canopy');
    expect(skinFileName(name)).toBe('Forest canopy.dggr-skin.json');
    // Supplementary letters are valid in skin names and take two UTF-16 code units.
    const unicode = 'a' + '𐐀'.repeat(39);
    expect(skinFileName(unicode)).toBe(unicode + '.dggr-skin.json');
  });

  it('makes reserved Windows device names usable in the save dialog', () => {
    for (const name of ['CON', 'nul', 'PrN', 'AUX', 'COM1', 'lpt9', 'COM¹']) {
      expect(skinFileName(name)).toBe(`_${name}.dggr-skin.json`);
    }
    expect(skinFileName('CONTACT')).toBe('CONTACT.dggr-skin.json');
  });

  it('picks unique names and ids', () => {
    expect(uniqueName('Matrix', ['Default', 'Matrix'])).toBe('Matrix 2');
    expect(uniqueName('matrix copy', ['Matrix copy', 'matrix copy 2'])).toBe('matrix copy 3');
    expect(uniqueName('', [])).toBe('My skin');
    const id = newSkinId(['skin-a']);
    expect(id).toMatch(/^skin-[a-z0-9]+$/);
  });

  it('keeps a full-length imported name and makes room for the suffix only on a collision', () => {
    const full = '🌲'.repeat(40);
    expect(uniqueName(full, [])).toBe(full);
    const taken = [full, ...Array.from({ length: 8 }, (_, i) => `${'🌲'.repeat(38)} ${i + 2}`)];
    expect(uniqueName(full, taken)).toBe(`${'🌲'.repeat(37)} 10`);
  });

  it('cleans names', () => {
    expect(cleanText('a\nb\u202ec', 10)).toBe('abc');
    expect(cleanText('x'.repeat(50), 40)).toHaveLength(40);
  });

  it('reads a skin’s emotes-as-text default: true, false, or no opinion', () => {
    const t = (v: unknown) =>
      (parseSkin({ format: 'dggr-skin', text: { emotesAsText: v } }) as { skin: Skin }).skin.text.emotesAsText;
    expect(t(true)).toBe(true);
    expect(t(false)).toBe(false);
    expect(t('yes')).toBeNull();
    expect(t(undefined)).toBeNull();
    for (const s of BUILTIN_SKINS) expect(s.text.emotesAsText, s.id).toBeNull();
  });

  it('Android remembers "Show emotes as text"', () => {
    const store = (v: unknown) => ({ getItem: () => JSON.stringify(v), setItem: () => {} });
    expect(loadPrefs(store({})).emotesAsText).toBe(false);
    expect(loadPrefs(store({ emotesAsText: true })).emotesAsText).toBe(true);
    expect(loadPrefs(store({ emotesAsText: 'yes' })).emotesAsText).toBe(false);
  });

  it('Android remembers a valid skin choice only', () => {
    const store = (v: unknown) => ({ getItem: () => JSON.stringify(v), setItem: () => {} });
    expect(loadPrefs(store({})).skin).toBe('default');
    expect(loadPrefs(store({ skin: 'skin-abc123' })).skin).toBe('skin-abc123');
    expect(loadPrefs(store({ skin: '../x' })).skin).toBe('default');
  });
});
