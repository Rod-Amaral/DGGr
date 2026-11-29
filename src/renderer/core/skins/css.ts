// Builds the stylesheet for a skin. Input is a skin that went through
// parseSkin() (model.ts), so every value here is already a checked colour,
// a clamped number, a choice from a fixed list, a nick/emote code matching a
// strict pattern, or an image data: URL with only base64 characters. The
// effects and animations are DGGr's own (not destiny.gg's CSS, AGENTS.md rule 6).

import { isEmptyNameStyle, NAME_GROUPS, type NameStyle, type Skin } from './model';

/** The app's own font (app.css --font), for previews of skins that keep it. */
export const APP_FONT_STACK =
  "'Roboto', 'Segoe UI', system-ui, -apple-system, Helvetica, 'Trebuchet MS', Verdana, sans-serif";

export const FONT_STACKS: Record<Exclude<Skin['text']['font'], 'default'>, string> = {
  system: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  mono: "'Cascadia Mono', Consolas, 'SFMono-Regular', Menlo, 'Roboto Mono', 'DejaVu Sans Mono', monospace",
  serif: "Georgia, 'Noto Serif', 'Times New Roman', serif",
  rounded: "'Nunito', 'Varela Round', 'Arial Rounded MT Bold', 'Segoe UI', system-ui, sans-serif",
};

/** Where name styles apply. Later entries win over earlier ones. */
function nameTargets(skin: Skin): [string, string[], NameStyle][] {
  const out: [string, string[], NameStyle][] = [];
  const add = (key: string, selectors: string[], style: NameStyle | null) => {
    if (style && !isEmptyNameStyle(style)) out.push([key, selectors, style]);
  };
  add('everyone', ['.msg-chat > .user'], skin.names.everyone);
  for (const group of NAME_GROUPS) add(`group:${group.key}`, group.selectors, skin.names.groups[group.key] ?? null);
  add('tagged', ['.msg-chat.msg-tagged > .user'], skin.names.tagged);
  add('self', ['.msg-chat.msg-own > .user'], skin.names.self);
  for (const [nick, style] of Object.entries(skin.names.users)) {
    add(`user:${nick}`, [`.msg-chat[data-username="${nick}"] > .user`], style);
  }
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

function imageUrl(dataUrl: string): string {
  // data: URLs from parseSkin only hold [A-Za-z0-9+/=;:,] characters.
  return `url("${dataUrl}")`;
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

/** The skin as CSS text. Empty for a skin that changes nothing. */
export function skinCss(skin: Skin, opts: SkinCssOptions = {}): string {
  const images = opts.images !== false;
  let css = '';
  const usedKeyframes = new Set<string>();

  // Colours and text: the app stylesheet's own variables.
  const vars = Object.entries(skin.colors).map(([k, v]) => `--${k}: ${v}`);
  if (skin.text.font !== 'default') vars.push(`--font: ${FONT_STACKS[skin.text.font]}`);
  if (skin.text.radius !== null) vars.push(`--radius: ${skin.text.radius}px`);
  css += block('html:root', vars);
  if (skin.text.size !== null) css += block('html body', [`font-size: ${skin.text.size}px !important`]);

  // Names, in chat and in the editor's previews.
  for (const [key, selectors, style] of nameTargets(skin)) {
    const decl = nameRule(style);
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
  const opacity = `opacity: ${bg.opacity / 100}`;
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
    css +=
      '@media (prefers-reduced-motion: reduce) {\n' +
      '  .msg-chat > .user, .skin-name-preview, .chat-lines > .msg-chat, .chat-menu { animation: none !important; }\n' +
      '}\n';
  }
  return css;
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
  'menu-fade': '@keyframes dggr-menu-fade {\n  from { opacity: 0; }\n}\n',
  'menu-scale': '@keyframes dggr-menu-scale {\n  from { opacity: 0; transform: scale(0.96); }\n}\n',
  'menu-slide': '@keyframes dggr-menu-slide {\n  from { opacity: 0; transform: translateY(12px); }\n}\n',
};
