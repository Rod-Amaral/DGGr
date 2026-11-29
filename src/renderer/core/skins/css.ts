// Builds the stylesheet for a skin. Input is a skin that went through
// parseSkin() (model.ts), so every value here is already a checked colour,
// a clamped number, a choice from a fixed list, a nick/emote code matching a
// strict pattern, or an image data: URL with only base64 characters. The
// effects and animations are DGGr's own (not destiny.gg's CSS, AGENTS.md rule 6).

import { imageSource, isEmptyNameStyle, NAME_GROUPS, toRgbHex, type NameStyle, type Skin } from './model';

/** The app's own font (app.css --font), for previews of skins that keep it. */
export const APP_FONT_STACK =
  "'Roboto', 'Segoe UI', system-ui, -apple-system, Helvetica, 'Trebuchet MS', Verdana, sans-serif";

export const FONT_STACKS: Record<Exclude<Skin['text']['font'], 'default'>, string> = {
  system: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  mono: "'Cascadia Mono', Consolas, 'SFMono-Regular', Menlo, 'Roboto Mono', 'DejaVu Sans Mono', monospace",
  serif: "Georgia, 'Noto Serif', 'Times New Roman', serif",
  rounded: "'Nunito', 'Varela Round', 'Arial Rounded MT Bold', 'Segoe UI', system-ui, sans-serif",
};

/**
 * Groups whose names have an effect of their own (rainbow, pulse, gradient…),
 * which "People you tagged" and "Your name" must leave alone: their colour
 * reset would wipe the effect (a tagged tier 5 sub lost the rainbow). Tier 5
 * counts even unstyled, because destiny.gg itself draws it as a rainbow,
 * unless the skin's "everyone" colour already replaced that.
 */
function groupsWithEffects(skin: Skin): (typeof NAME_GROUPS)[number][] {
  return NAME_GROUPS.filter((g) => {
    const style = skin.names.groups[g.key];
    if (style && !isEmptyNameStyle(style)) return style.effect !== 'none';
    return g.key === 'tier5' && !skin.names.everyone?.color;
  });
}

/**
 * `.msg-chat<extra> > .user`, skipping names in `skip` groups. The skips use
 * :not(:where(…)), which adds no specificity, so the order of the rules (and
 * a chosen person's own style) still decides as before.
 */
function nameSelector(extra: string, skip: (typeof NAME_GROUPS)[number][]): string {
  const msgSkips: string[] = [];
  const userSkips: string[] = [];
  for (const g of skip) {
    for (const sel of g.selectors) {
      const [msg, user] = sel.split(' > ');
      const msgClasses = msg!.replace('.msg-chat', '');
      const userClasses = user!.replace('.user', '');
      if (msgClasses) msgSkips.push(msgClasses);
      if (userClasses) userSkips.push(userClasses);
    }
  }
  const not = (list: string[]) => (list.length ? `:not(:where(${list.join(', ')}))` : '');
  return `.msg-chat${extra}${not(msgSkips)} > .user${not(userSkips)}`;
}

export interface NameRule {
  key: string;
  selectors: string[];
  style: NameStyle;
  decl: string[];
}

/** The name rules, in cascade order: later entries win over earlier ones. */
export function nameRules(skin: Skin): NameRule[] {
  const out: NameRule[] = [];
  const add = (key: string, selectors: string[], style: NameStyle | null) => {
    if (style && !isEmptyNameStyle(style)) out.push({ key, selectors, style, decl: nameRule(style) });
  };
  const skip = groupsWithEffects(skin);
  add('everyone', ['.msg-chat > .user'], skin.names.everyone);
  for (const group of NAME_GROUPS) add(`group:${group.key}`, group.selectors, skin.names.groups[group.key] ?? null);
  add('tagged', [nameSelector('.msg-tagged', skip)], skin.names.tagged);
  add('self', [nameSelector('.msg-own', skip)], skin.names.self);
  for (const [nick, style] of Object.entries(skin.names.users)) {
    add(`user:${nick}`, [`.msg-chat[data-username="${nick}"] > .user`], style);
  }
  // The same rules for names in the user list (.user-entry rows carry the same
  // classes as chat lines). :is() of two classes counts as one class, so the
  // order of the rules decides there exactly as in chat.
  for (const r of out) r.selectors = r.selectors.map((s) => s.replace(/^\.msg-chat/, ':is(.msg-chat, .user-entry)'));
  return out;
}

const RAINBOW = '#ff5a5a, #ffb950, #f7f75a, #5cf58a, #57c8ff, #a77bff, #ff5a5a';

function nameRule(style: NameStyle): string[] {
  const c = style.color ?? 'currentColor';
  const c2 = style.color2 ?? '#ffffff';
  const decl: string[] = [];
  if (style.color) {
    // Wins over destiny.gg's flair colours and effects (flairs.css loads after the app's sheet).
    decl.push(
      `color: ${style.color} !important`,
      `-webkit-text-fill-color: ${style.color} !important`,
      'background: none !important',
      'text-shadow: none !important',
      'animation: none !important',
    );
  }
  const clip = [
    '-webkit-background-clip: text !important',
    'background-clip: text !important',
    '-webkit-text-fill-color: transparent !important',
  ];
  switch (style.effect) {
    case 'rainbow':
      decl.push(
        `background: linear-gradient(90deg, ${RAINBOW}) var(--dggr-x) 0 / 200% 100% !important`,
        ...clip,
        'animation: dggr-name-slide 4s linear infinite !important',
      );
      break;
    case 'glow':
      decl.push(`text-shadow: 0 0 2px ${c}, 0 0 8px ${c} !important`);
      break;
    case 'pulse':
      decl.push('animation: dggr-name-pulse 1.6s ease-in-out infinite !important');
      break;
    case 'breathe':
      // Slowly between the two colours, glowing a little at the turn.
      decl.push(
        `--dggr-c1: ${c}`,
        `--dggr-c2: ${style.color2 ?? c}`,
        '--dggr-c: var(--dggr-c1)', // Keep the starting colour when animation is disabled.
        'color: var(--dggr-c) !important',
        '-webkit-text-fill-color: var(--dggr-c) !important',
        'animation: dggr-name-breathe 3.2s ease-in-out infinite !important',
      );
      break;
    case 'shimmer':
      decl.push(
        `background: linear-gradient(100deg, ${c} 35%, ${c2} 50%, ${c} 65%) var(--dggr-x) 0 / 250% 100% !important`,
        ...clip,
        'animation: dggr-name-slide 2.6s linear infinite !important',
      );
      break;
    case 'gradient':
      decl.push(`background: linear-gradient(90deg, ${c}, ${c2}) !important`, ...clip);
      break;
    case 'none':
      break;
  }
  if (style.halo) {
    // drop-shadow, not text-shadow: it also works on gradient-filled (background-clip) text.
    // One soft shadow: a stronger glow makes small names hard to read.
    decl.push(`filter: drop-shadow(0 0 1.5px ${style.halo}) !important`);
  }
  return decl;
}

function block(selector: string, decl: string[]): string {
  return decl.length ? `${selector} {\n  ${decl.join(';\n  ')};\n}\n` : '';
}

function imageUrl(ref: string): string {
  // data: URLs from parseSkin only hold [A-Za-z0-9+/=;:,] characters; asset
  // references become one of the app's own fixed URLs (ASSET_IMAGES).
  return `url("${imageSource(ref)}")`;
}

function textureImage(skin: Skin): { image: string; size: string } {
  const { texture, textureColor: c, textureSize: s } = skin.background;
  switch (texture) {
    case 'dots':
      return { image: `radial-gradient(circle, ${c} 1px, transparent 1.6px)`, size: `${s}px ${s}px` };
    case 'grid':
      return {
        image: `linear-gradient(${c} 1px, transparent 1px), linear-gradient(90deg, ${c} 1px, transparent 1px)`,
        size: `${s}px ${s}px`,
      };
    case 'stripes':
      return {
        image: `repeating-linear-gradient(45deg, ${c} 0, ${c} 1px, transparent 1px, transparent ${s / 2}px)`,
        size: 'auto',
      };
    case 'checks':
      return { image: `conic-gradient(${c} 25%, transparent 0 50%, ${c} 0 75%, transparent 0)`, size: `${s}px ${s}px` };
    case 'scanlines':
      return {
        image: `repeating-linear-gradient(0deg, ${c} 0, ${c} 1px, transparent 1px, transparent ${Math.max(2, Math.round(s / 4))}px)`,
        size: 'auto',
      };
  }
}

export interface SkinCssOptions {
  /** Leave out images (for the small start-up cache). */
  images?: boolean;
}

/** Match browser-drawn controls to opaque menu panels. Translucent panels depend on the layer behind them. */
function lightPanel(color: string | undefined): boolean {
  if (!color || (color.length === 5 && !color.endsWith('f')) || (color.length === 9 && !color.endsWith('ff'))) {
    return false;
  }
  const rgb = toRgbHex(color);
  const red = parseInt(rgb.slice(1, 3), 16);
  const green = parseInt(rgb.slice(3, 5), 16);
  const blue = parseInt(rgb.slice(5, 7), 16);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 150;
}

/** The skin as CSS text. Empty for a skin that changes nothing. */
export function skinCss(skin: Skin, opts: SkinCssOptions = {}): string {
  const images = opts.images !== false;
  let css = '';
  const usedKeyframes = new Set<string>();

  // Colours and text: the app stylesheet's own variables.
  const vars = Object.entries(skin.colors).map(([k, v]) => `--${k}: ${v}`);
  if (lightPanel(skin.colors['bg-panel'])) {
    // Several status colours are traditionally pale on dark. Set their light equivalents
    // alongside the native controls, including when the user edits or exports this palette.
    vars.push(
      'color-scheme: light',
      '--action-link: var(--link)',
      '--action-error: var(--error-text)',
      '--event-gold: var(--warn)',
      '--combo-orange: #9b4d0d',
      '--combo-rainbow: #a22c37, #78580e, #246a3e, #22659a, #773aa1',
      '--broadcast-bg: var(--bg-panel)',
      '--event-progress-bg: var(--bg-hover)',
      '--event-remaining-bg: var(--bg-raised)',
      '--scroll-notify-bg: var(--bg-raised)',
      '--autocomplete-bg: var(--bg-panel)',
    );
  }
  if (skin.text.font !== 'default') vars.push(`--font: ${FONT_STACKS[skin.text.font]}`);
  if (skin.text.radius !== null) vars.push(`--radius: ${skin.text.radius}px`);
  css += block('html:root', vars);
  if (skin.text.size !== null) css += block('html body', [`font-size: ${skin.text.size}px !important`]);

  // Names, in chat and in the editor's previews.
  for (const { key, selectors, style, decl } of nameRules(skin)) {
    if (style.effect === 'rainbow' || style.effect === 'shimmer') usedKeyframes.add('slide');
    if (style.effect === 'pulse') usedKeyframes.add('pulse');
    if (style.effect === 'breathe') usedKeyframes.add('breathe');
    css += block([...selectors, `.skin-name-preview[data-name-key="${key}"]`].join(',\n'), decl);
  }

  // Icons: the skin's image replaces the line icon's paths.
  if (images) {
    for (const [key, ic] of Object.entries(skin.icons)) {
      const sel = `svg.icon[data-icon="${key}"]`;
      css += block(`${sel} > *`, ['display: none']);
      css += ic.tint
        ? block(sel, [
            `-webkit-mask: ${imageUrl(ic.image)} center / contain no-repeat`,
            `mask: ${imageUrl(ic.image)} center / contain no-repeat`,
            'background: currentColor',
          ])
        : block(sel, [`background: ${imageUrl(ic.image)} center / contain no-repeat`]);
    }
  }

  // Background layer (#skin-bg, made by ui/skins.ts) behind the chat.
  const bg = skin.background;
  const strength = bg.opacity / 100;
  const crt = bg.kind === 'crt' && strength > 0;

  // Emote tint: emotes and flair icons in shades of one colour, through the SVG
  // filter ui/skins.ts keeps in the page (EMOTE_TINT_FILTER, matrix from emoteTintMatrix()).
  // !important: destiny.gg's emote modifiers set filters of their own, which a
  // monochrome screen couldn't show either. On a CRT screen they glow, like the text.
  if (skin.text.emoteTint) {
    const glow = crt
      ? ` drop-shadow(0 0 ${n2(1 + 2 * strength)}px color-mix(in srgb, ${skin.text.emoteTint} ${Math.round(50 * strength)}%, transparent))`
      : '';
    css += block('#app .emote, #app .flair', [`filter: url(#${EMOTE_TINT_FILTER})${glow} !important`]);
  }
  const opacity = `opacity: ${strength}`;
  if (bg.kind === 'image' && bg.image && images) {
    const fit =
      bg.fit === 'tile'
        ? 'background-repeat: repeat'
        : `background-repeat: no-repeat; background-position: center; background-size: ${bg.fit === 'center' ? 'auto' : bg.fit}`;
    css += block(
      '#skin-bg .skin-bg-art',
      [
        `background-image: ${imageUrl(bg.image)}`,
        fit,
        opacity,
        bg.blur ? `filter: blur(${bg.blur}px)` : '',
        bg.blur ? `inset: -${bg.blur * 2}px` : '',
      ].filter(Boolean),
    );
  } else if (bg.kind === 'texture') {
    const t = textureImage(skin);
    css += block('#skin-bg .skin-bg-art', [`background-image: ${t.image}`, `background-size: ${t.size}`, opacity]);
  } else if (bg.kind === 'rain') {
    css += block('#skin-bg .skin-rain', [opacity]);
  } else if (crt) {
    css += crtCss(strength);
    usedKeyframes.add('crt');
  }

  // Animations.
  const motion: string[] = [];
  if (skin.motion.message !== 'none') {
    usedKeyframes.add(`msg-${skin.motion.message}`);
    const timing = skin.motion.message === 'typein' ? '0.35s steps(14, end)' : '0.22s ease-out';
    motion.push(
      block('.chat-lines > .msg-chat.skin-enter', [`animation: dggr-msg-${skin.motion.message} ${timing} both`]),
    );
  }
  if (skin.motion.menu !== 'none') {
    usedKeyframes.add(`menu-${skin.motion.menu}`);
    motion.push(block('.chat-menu:not([hidden])', [`animation: dggr-menu-${skin.motion.menu} 0.16s ease-out`]));
  }
  css += motion.join('');
  for (const name of usedKeyframes) css += KEYFRAMES[name] ?? '';
  if (skin.motion.respectReducedMotion && (usedKeyframes.size > 0 || bg.kind === 'rain')) {
    // Anchor the name selectors to beat the !important tier, nickname and preview rules above.
    css +=
      '@media (prefers-reduced-motion: reduce) {\n' +
      '  #app :is(.msg-chat, .user-entry) > .user, #app .skin-name-preview,\n' +
      '  .chat-lines > .msg-chat, .chat-menu, #skin-fx, #skin-fx::before { animation: none !important; }\n' +
      '}\n';
  }
  return css;
}

/** Two decimals, so the CSS stays short and stable. */
const n2 = (n: number) => String(Math.round(n * 100) / 100);

/** Id of the SVG filter that tints emotes (made by ui/skins.ts). */
export const EMOTE_TINT_FILTER = 'dggr-emote-tint';

/**
 * `<feColorMatrix type="matrix">` values that turn a pixel into its brightness in
 * `tint`: black stays black, white becomes the tint. Brightness is lifted a little
 * (×1.3), so mid-tone emotes don't come out dim. Alpha is kept.
 */
export function emoteTintMatrix(tint: string): string {
  const rgb = toRgbHex(tint);
  const rows = [1, 3, 5].map((i) => {
    const c = (parseInt(rgb.slice(i, i + 2), 16) / 255) * 1.3;
    return [0.2126, 0.7152, 0.0722].map((w) => String(Math.round(w * c * 10000) / 10000)).join(' ') + ' 0 0';
  });
  return [...rows, '0 0 0 1 0'].join('  ');
}

/**
 * The CRT screen, at `k` strength (0–1). DGGr's own effect, all CSS:
 * - behind the chat, the tube's glow in the accent colour, brightest in the middle;
 * - every text glowing in its own colour (phosphor bloom). Names get it as a
 *   drop-shadow, which also works on gradient-filled names; a name style's own glow (halo) wins;
 * - over the whole app (#skin-fx): scanlines that flicker faintly, a refresh band
 *   that rolls down the screen, and a dark, rounded tube edge.
 */
function crtCss(k: number): string {
  const glow = `color-mix(in srgb, currentColor ${Math.round(70 * k)}%, transparent)`;
  const blur = n2(1 + 3 * k);
  return (
    block('#skin-bg .skin-bg-art', [
      `background: radial-gradient(ellipse 80% 70% at 50% 45%, color-mix(in srgb, var(--accent) ${Math.round(14 * k)}%, transparent), transparent 100%)`,
    ]) +
    block('#app', [`text-shadow: 0 0 ${blur}px ${glow}`]) +
    block(':is(.msg-chat, .user-entry) > .user, .skin-name-preview', [
      'text-shadow: none',
      `filter: drop-shadow(0 0 ${blur}px ${glow})`,
    ]) +
    block('#skin-fx', [
      'display: block',
      `background: linear-gradient(180deg, transparent, color-mix(in srgb, var(--accent) ${Math.round(7 * k)}%, transparent), transparent) 0 -20vh / 100% 20vh no-repeat`,
      'animation: dggr-crt-roll 9s linear infinite',
    ]) +
    block('#skin-fx::before', [
      `background: repeating-linear-gradient(180deg, rgba(0, 0, 0, ${n2(0.45 * k)}) 0 1px, transparent 1px 3px)`,
      'animation: dggr-crt-flicker 0.12s steps(2, jump-none) infinite',
    ]) +
    block('#skin-fx::after', [
      `background: radial-gradient(ellipse 75% 70% at 50% 50%, transparent 55%, rgba(0, 0, 0, ${n2(0.7 * k)}) 100%)`,
      `box-shadow: inset 0 0 ${Math.round(18 + 40 * k)}px rgba(0, 0, 0, ${n2(0.8 * k)}), 0 0 0 40px rgba(0, 0, 0, ${n2(k)})`,
      `border-radius: ${Math.round(6 + 16 * k)}px`,
    ])
  );
}

const KEYFRAMES: Record<string, string> = {
  // The name rules set colour and background with !important (to beat destiny.gg's
  // flair styles), and animations can't change !important values. So the effects
  // animate registered custom properties, which those values read.
  slide:
    "@property --dggr-x {\n  syntax: '<percentage>';\n  inherits: false;\n  initial-value: 0%;\n}\n" +
    '@keyframes dggr-name-slide {\n  from { --dggr-x: 0%; }\n  to { --dggr-x: -200%; }\n}\n',
  pulse: '@keyframes dggr-name-pulse {\n  50% { filter: brightness(1.6) drop-shadow(0 0 4px currentColor); }\n}\n',
  breathe:
    "@property --dggr-c {\n  syntax: '<color>';\n  inherits: false;\n  initial-value: transparent;\n}\n" +
    '@keyframes dggr-name-breathe {\n  0%, 100% { --dggr-c: var(--dggr-c1); }\n  50% { --dggr-c: var(--dggr-c2); }\n}\n',
  'msg-fade': '@keyframes dggr-msg-fade {\n  from { opacity: 0; }\n}\n',
  'msg-slide': '@keyframes dggr-msg-slide {\n  from { opacity: 0; transform: translateX(-10px); }\n}\n',
  'msg-typein':
    '@keyframes dggr-msg-typein {\n  from { clip-path: inset(0 100% 0 0); }\n  to { clip-path: inset(0 0 0 0); }\n}\n',
  crt:
    '@keyframes dggr-crt-roll {\n  from { background-position: 0 -20vh; }\n  to { background-position: 0 120vh; }\n}\n' +
    '@keyframes dggr-crt-flicker {\n  from { opacity: 1; }\n  to { opacity: 0.82; }\n}\n',
  'menu-fade': '@keyframes dggr-menu-fade {\n  from { opacity: 0; }\n}\n',
  'menu-scale': '@keyframes dggr-menu-scale {\n  from { opacity: 0; transform: scale(0.96); }\n}\n',
  'menu-slide': '@keyframes dggr-menu-slide {\n  from { opacity: 0; transform: translateY(12px); }\n}\n',
};
