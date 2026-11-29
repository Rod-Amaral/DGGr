// The Skins menu: pick a skin, make your own, import/export, and edit the skin
// in use (colours, background, names, icons, text and motion, emotes).
// Changes show at once; a built-in skin is copied on its first change.

import type { Chat } from '../../chat';
import { isBuiltinSkin } from '../../core/skins/builtins';
import {
  assetImage,
  color,
  COLOR_GROUPS,
  COLORS,
  colorDefault,
  FONT_LABELS,
  FONTS,
  ICONS,
  IMAGE_FITS,
  LIMITS,
  MENU_ANIMS,
  MESSAGE_ANIMS,
  NAME_EFFECT_LABELS,
  NAME_EFFECTS,
  NAME_GROUPS,
  NICK_RE,
  RAIN_SPEEDS,
  TEXTURES,
  toRgbHex,
  type NameEffect,
  type NameStyle,
  type Skin,
} from '../../core/skins/model';
import type { SkinImageKind } from '../../../shared/skin-files';
import { APP_FONT_STACK, FONT_STACKS } from '../../core/skins/css';
import { h, icon } from '../dom';
import { prepareSkinImage } from '../skin-images';
import type { SkinSection } from '../skins';
import { Menu } from './base';

const SECTIONS: [SkinSection, string][] = [
  ['colors', 'Colours'],
  ['background', 'Background'],
  ['names', 'Names and users'],
  ['icons', 'Icons'],
  ['text', 'Text and motion'],
  ['emotes', 'Skin emotes'],
];

const LABELS: Record<string, string> = {
  none: 'None',
  image: 'Image or animation',
  texture: 'Texture',
  rain: 'Digital rain',
  crt: 'CRT screen',
  cover: 'Cover',
  contain: 'Fit',
  tile: 'Tile',
  center: 'Centre',
  dots: 'Dots',
  grid: 'Grid',
  stripes: 'Stripes',
  checks: 'Checks',
  scanlines: 'Scanlines',
  slow: 'Slow',
  normal: 'Normal',
  fast: 'Fast',
  fade: 'Fade',
  slide: 'Slide',
  typein: 'Type in',
  scale: 'Scale',
};

export class SkinMenu extends Menu {
  private section: SkinSection = 'colors';
  private editorVisit = 0;
  private cards: HTMLElement;
  private actions: HTMLElement;
  private note: HTMLElement;
  private nameBar: HTMLElement;
  private tabs: HTMLElement;
  private content: HTMLElement;

  constructor(chat: Chat) {
    super(chat, 'skins', 'Skins', { className: 'skin-menu' });
    this.cards = h('div', { class: 'skin-cards', role: 'list' });
    this.actions = h('div', { class: 'btn-row skin-actions' });
    this.note = h('p', { class: 'skin-note muted small', role: 'status', hidden: true });
    this.nameBar = h('div', { class: 'skin-name-row' });
    this.tabs = h('div', { class: 'skin-tabs', role: 'tablist' });
    this.content = h('div', { class: 'skin-section' });
    for (const [id, label] of SECTIONS) {
      const tab = h('button', { class: 'skin-chip', type: 'button', role: 'tab', dataset: { section: id } }, label);
      tab.addEventListener('click', () => {
        this.skins.discardPreview();
        this.section = id;
        this.render();
      });
      this.tabs.append(tab);
    }
    this.body.append(this.cards, this.actions, this.note, this.nameBar, this.tabs, this.content);
    chat.skins.onChange(() => {
      if (this.visible) this.renderTop();
    });
  }

  protected override onShow(): void {
    this.render();
  }

  protected override onHide(): void {
    this.editorVisit += 1;
    this.skins.discardPreview();
  }

  private get skins() {
    return this.chat.skins;
  }

  private get skin(): Skin {
    return this.skins.active;
  }

  private say(text: string): void {
    this.note.textContent = text;
    this.note.hidden = !text;
  }

  /** Applies a change to the skin in use. `save` false: live preview while dragging. */
  private async change(fn: (s: Skin) => void, save = true, redraw = false): Promise<boolean> {
    const { ok, copied } = await this.skins.update(fn, save);
    if (!ok) {
      this.say('Couldn’t save the skin on this device.');
      this.render();
    } else if (copied) {
      this.say(`Built-in skins don’t change, so your edits went into a copy: “${copied}”.`);
      this.render();
    } else if (redraw) {
      this.renderSection();
    }
    return ok;
  }

  render(): void {
    this.renderTop();
    this.renderSection();
  }

  private renderTop(): void {
    const active = this.skin;
    this.cards.replaceChildren(...this.skins.all.map((s) => this.card(s, s.id === active.id)));

    const btn = (label: string, title: string, fn: () => void, cls = 'btn small') => {
      const b = h('button', { class: cls, type: 'button', title }, label);
      b.addEventListener('click', fn);
      return b;
    };
    const builtin = isBuiltinSkin(active.id);
    // Rebuilding the button after a skin switch or reopening the menu clears its confirmation.
    let confirmUntil = 0;
    const del = btn('Delete', 'Delete this skin from this device', () => {
      const now = performance.now();
      if (now >= confirmUntil) {
        confirmUntil = now + 4000;
        del.textContent = 'Delete it?';
        setTimeout(() => {
          if (!del.disabled && performance.now() >= confirmUntil) del.textContent = 'Delete';
        }, 4000);
        return;
      }
      del.disabled = true;
      const name = active.name;
      void this.skins.remove(active.id).then((removed) => {
        this.say(removed ? `Deleted “${name}”.` : `Couldn’t delete “${name}” from this device.`);
        this.render();
      });
    });
    this.actions.replaceChildren(
      btn('New skin', 'Start a new skin from Default', () => {
        void this.skins.create().then((s) => {
          this.say(s ? `Made “${s.name}”. Change anything below; it saves as you go.` : 'Couldn’t save the new skin.');
          this.render();
        });
      }),
      btn('Import', 'Add a skin from a file', () => void this.importSkin()),
      btn('Duplicate', 'Make a copy of this skin', () => {
        void this.skins.duplicate(active.id).then((s) => {
          this.say(s ? `Made “${s.name}”.` : 'Couldn’t save the copy.');
          this.render();
        });
      }),
      btn('Export', 'Save this skin as a file, to share it or use it on another device', () => {
        void this.skins.exportSkin(active.id).then((ok) => ok && this.say(`Exported “${active.name}”.`));
      }),
    );
    if (!builtin) this.actions.append(del);

    if (builtin) {
      this.nameBar.replaceChildren(
        h(
          'p',
          { class: 'muted small' },
          `“${active.name}” is built in. Change anything below and DGGr makes your own copy to edit.`,
        ),
      );
    } else {
      const input = h('input', {
        class: 'form-control',
        name: 'skin-name',
        value: active.name,
        maxlength: String(LIMITS.name),
        'aria-label': 'Skin name',
        spellcheck: 'false',
      });
      input.addEventListener('change', () => {
        if (input.value.trim()) this.skins.rename(active.id, input.value);
        input.value = this.skin.name;
      });
      this.nameBar.replaceChildren(h('label', { class: 'skin-row' }, h('span', null, 'Name'), input));
    }
    for (const tab of this.tabs.children) {
      const on = (tab as HTMLElement).dataset.section === this.section;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', String(on));
    }
  }

  private card(skin: Skin, active: boolean): HTMLElement {
    const c = (key: string) => skin.colors[key] ?? colorDefault(key);
    // Each card in its own skin's colours and font (not the skin in use).
    const preview = h(
      'div',
      {
        class: 'skin-card-preview',
        style: {
          background: c('bg'),
          color: c('text'),
          borderColor: c('border'),
          fontFamily: skin.text.font === 'default' ? APP_FONT_STACK : FONT_STACKS[skin.text.font],
        },
      },
      h(
        'span',
        { class: 'skin-card-line' },
        h('span', { style: { color: skin.names.everyone?.color ?? c('name'), fontWeight: '500' } }, 'destiny'),
        ': hi chat',
      ),
      h('span', { class: 'skin-card-line', style: { color: c('green') } }, '>greentext'),
      h('span', { class: 'skin-card-accent', style: { background: c('accent') } }),
    );
    const card = h(
      'button',
      {
        class: ['skin-card', active && 'active'],
        type: 'button',
        role: 'listitem',
        'aria-pressed': String(active),
        dataset: { skin: skin.id },
      },
      preview,
      h(
        'span',
        { class: 'skin-card-name' },
        h('span', { class: 'skin-card-title' }, skin.name),
        h('span', { class: 'skin-card-badge' }, active ? 'In use' : isBuiltinSkin(skin.id) ? 'Built in' : ''),
      ),
    );
    card.addEventListener('click', () => {
      if (skin.id === this.skin.id) return;
      this.skins.activate(skin.id);
      this.say('');
      this.render();
    });
    return card;
  }

  private async importSkin(): Promise<void> {
    const pick = await this.chat.bridge.skins.importFile();
    if ('cancelled' in pick) return;
    if ('error' in pick) {
      this.say(pick.error);
      return;
    }
    const result = await this.skins.importText(pick.text);
    if ('error' in result) {
      this.say(result.error);
      return;
    }
    const skipped = result.dropped.length
      ? ` Some parts weren’t valid and were left out: ${result.dropped.slice(0, 5).join(', ')}${result.dropped.length > 5 ? '…' : ''}.`
      : '';
    this.say(`Imported “${result.skin.name}”.${skipped}`);
    this.render();
  }

  // -------------------------------------------------------------------------
  // Sections
  // -------------------------------------------------------------------------

  private renderSection(): void {
    const parts: (HTMLElement | null)[] = [];
    switch (this.section) {
      case 'colors':
        parts.push(...this.colorsSection());
        break;
      case 'background':
        parts.push(...this.backgroundSection());
        break;
      case 'names':
        parts.push(...this.namesSection());
        break;
      case 'icons':
        parts.push(...this.iconsSection());
        break;
      case 'text':
        parts.push(...this.textSection());
        break;
      case 'emotes':
        parts.push(...this.emotesSection());
        break;
    }
    if (this.section !== 'emotes') {
      const base = this.skins.baseOf(this.skin);
      const reset = h('button', { class: 'btn small', type: 'button' }, `Reset to ${base.name}`);
      reset.title = `Put this section back the way the ${base.name} skin has it`;
      reset.addEventListener('click', () => {
        void this.skins.resetSection(this.section).then(({ ok, copied }) => {
          if (!ok) this.say('Couldn’t save the skin on this device.');
          else if (copied) this.say(`Your edits went into a copy: “${copied}”.`);
          this.render();
        });
      });
      parts.push(h('div', { class: 'skin-row skin-reset' }, reset));
    }
    this.content.replaceChildren(...parts.filter((p): p is HTMLElement => !!p));
  }

  private row(label: string | Node, ...controls: (Node | null)[]): HTMLElement {
    return h(
      'div',
      { class: 'skin-row' },
      h('span', { class: 'skin-row-label' }, label),
      h('span', { class: 'skin-row-controls' }, controls),
    );
  }

  private heading(text: string): HTMLElement {
    return h('h4', { class: 'skin-heading' }, text);
  }

  /** Buttons for a fixed list of choices. */
  private choices<T extends string>(
    name: string,
    values: readonly T[],
    current: T,
    onPick: (v: T) => void,
    labels: Record<string, string> = LABELS,
  ): HTMLElement {
    const box = h('span', { class: 'skin-choices', role: 'radiogroup', dataset: { name } });
    for (const v of values) {
      const b = h(
        'button',
        { class: ['skin-chip', v === current && 'active'], type: 'button', role: 'radio', dataset: { value: v } },
        labels[v] ?? v,
      );
      b.setAttribute('aria-checked', String(v === current));
      b.addEventListener('click', () => onPick(v));
      box.append(b);
    }
    return box;
  }

  /** Colour picker plus a hex field (which also takes #rrggbbaa for transparency). */
  private colorInput(name: string, value: string, onInput: (c: string, save: boolean) => void): HTMLElement {
    const picker = h('input', { type: 'color', value: toRgbHex(value), name: `${name}-picker`, 'aria-label': name });
    const text = h('input', {
      class: 'form-control skin-hex',
      name,
      value,
      spellcheck: 'false',
      maxlength: '9',
      'aria-label': `${name} (hex)`,
    });
    picker.addEventListener('input', () => {
      text.value = picker.value;
      onInput(picker.value, false);
    });
    picker.addEventListener('change', () => onInput(picker.value, true));
    text.addEventListener('change', () => {
      const c = color(text.value);
      if (!c) {
        text.value = value;
        text.classList.add('invalid');
        setTimeout(() => text.classList.remove('invalid'), 1200);
        return;
      }
      picker.value = toRgbHex(c);
      onInput(c, true);
    });
    return h('span', { class: 'skin-color' }, picker, text);
  }

  private slider(
    name: string,
    value: number,
    [lo, hi]: readonly [number, number],
    unit: string,
    onInput: (n: number, save: boolean) => void,
  ): HTMLElement {
    const input = h('input', {
      type: 'range',
      min: String(lo),
      max: String(hi),
      step: '1',
      value: String(value),
      name,
    });
    const out = h('span', { class: 'skin-slider-value' }, `${value}${unit}`);
    input.addEventListener('input', () => {
      out.textContent = `${input.value}${unit}`;
      onInput(Number(input.value), false);
    });
    input.addEventListener('change', () => onInput(Number(input.value), true));
    return h('span', { class: 'skin-slider' }, input, out);
  }

  private colorsSection(): HTMLElement[] {
    const out: HTMLElement[] = [];
    for (const group of COLOR_GROUPS) {
      out.push(this.heading(group));
      for (const def of COLORS.filter((c) => c.group === group)) {
        const set = def.key in this.skin.colors;
        const clear = h(
          'button',
          { class: 'skin-icon-btn', type: 'button', title: 'Back to the app’s colour', hidden: !set },
          icon('close'),
        );
        clear.addEventListener('click', () =>
          this.change(
            (s) => {
              delete s.colors[def.key];
            },
            true,
            true,
          ),
        );
        out.push(
          this.row(
            def.label,
            this.colorInput(`color-${def.key}`, this.skin.colors[def.key] ?? def.def, (c, save) => {
              this.change((s) => {
                s.colors[def.key] = c;
              }, save);
              clear.hidden = false;
            }),
            clear,
          ),
        );
      }
    }
    out.push(
      h(
        'p',
        { class: 'muted small' },
        'Tip: type an 8-digit colour like #000000cc for see-through panels over a background.',
      ),
    );
    return out;
  }

  private backgroundSection(): HTMLElement[] {
    const bg = this.skin.background;
    const out: HTMLElement[] = [
      this.row(
        'Type',
        this.choices('bg-kind', ['none', 'image', 'texture', 'rain', 'crt'] as const, bg.kind, (v) => {
          if (v === 'image' && !bg.image) {
            void this.pickImage('background', (url) =>
              this.change(
                (s) => {
                  s.background.image = url;
                  s.background.kind = 'image';
                },
                true,
                true,
              ),
            );
            return;
          }
          this.change(
            (s) => {
              s.background.kind = v;
            },
            true,
            true,
          );
        }),
      ),
    ];
    if (bg.kind === 'none' || bg.kind === 'image') {
      out.push(
        h('p', { class: 'muted small' }, 'For a moving background, choose a GIF, animated WebP or APNG (up to 3 MB).'),
      );
    }
    const opacity = this.row(
      'Strength',
      this.slider('bg-opacity', bg.opacity, LIMITS.opacity, '%', (n, save) =>
        this.change((s) => {
          s.background.opacity = n;
        }, save),
      ),
    );
    if (bg.kind === 'none') {
      out.push(h('p', { class: 'muted small' }, 'A plain background in the chat background colour (Colours).'));
    } else if (bg.kind === 'image') {
      const choose = h('button', { class: 'btn small', type: 'button' }, bg.image ? 'Change image' : 'Choose image');
      choose.addEventListener(
        'click',
        () =>
          void this.pickImage('background', (url) =>
            this.change(
              (s) => {
                s.background.image = url;
                s.background.kind = 'image';
              },
              true,
              true,
            ),
          ),
      );
      const asset = assetImage(bg.image);
      out.push(
        this.row(asset ? asset.label : 'Image', choose),
        ...(asset
          ? [
              h(
                'p',
                { class: 'muted small skin-credit' },
                `${asset.credit} Loaded from kasaneteto.jp while this skin is in use.`,
              ),
            ]
          : []),
        this.row(
          'Fit',
          this.choices('bg-fit', IMAGE_FITS, bg.fit, (v) =>
            this.change((s) => void (s.background.fit = v), true, true),
          ),
        ),
        opacity,
        this.row(
          'Blur',
          this.slider('bg-blur', bg.blur, LIMITS.blur, ' px', (n, save) =>
            this.change((s) => void (s.background.blur = n), save),
          ),
        ),
      );
    } else if (bg.kind === 'texture') {
      out.push(
        this.row(
          'Pattern',
          this.choices('bg-texture', TEXTURES, bg.texture, (v) =>
            this.change((s) => void (s.background.texture = v), true, true),
          ),
        ),
        this.row(
          'Colour',
          this.colorInput('bg-texture-color', bg.textureColor, (c, save) =>
            this.change((s) => void (s.background.textureColor = c), save),
          ),
        ),
        this.row(
          'Size',
          this.slider('bg-texture-size', bg.textureSize, LIMITS.textureSize, ' px', (n, save) =>
            this.change((s) => void (s.background.textureSize = n), save),
          ),
        ),
        opacity,
      );
    } else if (bg.kind === 'crt') {
      out.push(
        opacity,
        h(
          'p',
          { class: 'muted small' },
          'Scanlines, a dark tube edge, a faint flicker and text that glows in its own colour. The screen glows in the Accent colour (Colours). The flicker and the rolling band stop when your system asks for reduced motion (see Text and motion).',
        ),
      );
    } else {
      out.push(
        this.row(
          'Colour',
          this.colorInput('bg-rain-color', bg.rainColor, (c, save) =>
            this.change((s) => void (s.background.rainColor = c), save),
          ),
        ),
        this.row(
          'Speed',
          this.choices('bg-rain-speed', RAIN_SPEEDS, bg.rainSpeed, (v) =>
            this.change((s) => void (s.background.rainSpeed = v), true, true),
          ),
        ),
        opacity,
        h(
          'p',
          { class: 'muted small' },
          'The rain stands still when your system asks for reduced motion (see Text and motion).',
        ),
      );
    }
    return out;
  }

  private async pickImage(kind: SkinImageKind, done: (url: string) => void): Promise<void> {
    const skin = this.skin;
    const selection = this.skins.selectionRevision;
    const visit = this.editorVisit;
    const isCurrent = () =>
      this.visible && this.editorVisit === visit && this.skins.selectionRevision === selection && this.skin === skin;
    const pick = await this.chat.bridge.skins.pickImage(kind);
    if (!isCurrent()) return;
    if ('cancelled' in pick) return;
    if ('error' in pick) {
      this.say(pick.error);
      return;
    }
    const prepared = await prepareSkinImage(pick.dataUrl, kind);
    if (!isCurrent()) return;
    if ('error' in prepared) {
      this.say(prepared.error);
      return;
    }
    this.say('');
    done(prepared.url);
  }

  private nameStyleRow(
    key: string,
    label: string,
    sample: string,
    read: (skin: Skin) => NameStyle | null | undefined,
    set: (s: Skin, v: NameStyle | null) => void,
    removable = false,
  ): HTMLElement {
    const fallback: NameStyle = { color: null, color2: null, effect: 'none', halo: null };
    const current = read(this.skin) ?? fallback;
    const update = (patch: Partial<NameStyle>, save = true, redraw = false) =>
      this.change(
        (s) => {
          const next = { ...(read(s) ?? fallback), ...patch };
          set(s, next.color === null && next.effect === 'none' && !next.halo ? null : next);
        },
        save,
        redraw,
      );
    const preview = h('span', { class: 'skin-name-preview user', dataset: { nameKey: key } }, sample);
    const effect = h(
      'select',
      { class: 'form-control skin-effect', name: `name-effect-${key}`, 'aria-label': `${label}: effect` },
      NAME_EFFECTS.map((e) => h('option', { value: e, selected: e === current.effect }, NAME_EFFECT_LABELS[e])),
    );
    effect.addEventListener('change', () => update({ effect: effect.value as NameEffect }, true, true));
    const colorBox = current.color
      ? this.colorInput(`name-color-${key}`, current.color, (c, save) => update({ color: c }, save))
      : null;
    const setColor = h('button', { class: 'btn small', type: 'button' }, 'Set colour');
    setColor.addEventListener('click', () => update({ color: colorDefault('name') }, true, true));
    const clearColor = h(
      'button',
      { class: 'skin-icon-btn', type: 'button', title: 'Keep destiny.gg’s colour' },
      icon('close'),
    );
    clearColor.addEventListener('click', () => update({ color: null }, true, true));
    const needs2 = current.effect === 'gradient' || current.effect === 'shimmer' || current.effect === 'breathe';
    const haloBox = current.halo
      ? this.colorInput(`name-halo-${key}`, current.halo, (c, save) => update({ halo: c }, save))
      : null;
    const setHalo = h('button', { class: 'btn small', type: 'button' }, 'Add glow');
    setHalo.addEventListener('click', () => update({ halo: '#ffffff' }, true, true));
    const clearHalo = h('button', { class: 'skin-icon-btn', type: 'button', title: 'No glow' }, icon('close'));
    clearHalo.addEventListener('click', () => update({ halo: null }, true, true));
    const color2 = needs2
      ? this.colorInput(`name-color2-${key}`, current.color2 ?? '#ffffff', (c, save) => update({ color2: c }, save))
      : null;
    const remove = removable ? h('button', { class: 'btn small', type: 'button' }, 'Remove') : null;
    remove?.addEventListener('click', () => this.change((s) => set(s, null), true, true));
    return h(
      'div',
      { class: 'skin-name-row-item', dataset: { nameKey: key } },
      h('div', { class: 'skin-row' }, h('span', { class: 'skin-row-label' }, label, ' ', preview), remove),
      h(
        'div',
        { class: 'skin-row sub' },
        h('span', { class: 'skin-row-label muted' }, 'Colour'),
        h('span', { class: 'skin-row-controls' }, colorBox ? [colorBox, clearColor] : setColor),
      ),
      h(
        'div',
        { class: 'skin-row sub' },
        h('span', { class: 'skin-row-label muted' }, 'Effect'),
        h('span', { class: 'skin-row-controls' }, effect),
      ),
      color2
        ? h(
            'div',
            { class: 'skin-row sub' },
            h('span', { class: 'skin-row-label muted' }, 'Second colour'),
            h('span', { class: 'skin-row-controls' }, color2),
          )
        : null,
      h(
        'div',
        { class: 'skin-row sub' },
        h('span', { class: 'skin-row-label muted' }, 'Glow around letters'),
        h('span', { class: 'skin-row-controls' }, haloBox ? [haloBox, clearHalo] : setHalo),
      ),
    );
  }

  private namesSection(): HTMLElement[] {
    const me = this.chat.user.displayName || 'You';
    const out: HTMLElement[] = [
      this.nameStyleRow(
        'self',
        'Your name',
        me,
        (s) => s.names.self,
        (s, v) => void (s.names.self = v),
      ),
      this.nameStyleRow(
        'tagged',
        'People you tagged',
        'tagged',
        (s) => s.names.tagged,
        (s, v) => void (s.names.tagged = v),
      ),
      this.nameStyleRow(
        'everyone',
        'Everyone else',
        'everyone',
        (s) => s.names.everyone,
        (s, v) => void (s.names.everyone = v),
      ),
      this.heading('Subscribers and moderators'),
      ...NAME_GROUPS.map((g) =>
        this.nameStyleRow(
          `group:${g.key}`,
          g.label,
          g.key === 'mods' ? 'mod' : g.key.replace('tier', 'tier '),
          (s) => s.names.groups[g.key],
          (s, v) => {
            if (v) s.names.groups[g.key] = v;
            else delete s.names.groups[g.key];
          },
        ),
      ),
      h(
        'p',
        { class: 'muted small' },
        'A colour for everyone else replaces destiny.gg’s name colours. Subscriber tiers and moderators win over it; your name and tagged people win over those; the chosen people below win over all of them.',
      ),
      this.heading('Chosen people'),
    ];
    for (const nick of Object.keys(this.skin.names.users)) {
      const shown = this.chat.users?.get(nick)?.displayName ?? nick;
      out.push(
        this.nameStyleRow(
          `user:${nick}`,
          shown,
          shown,
          (s) => s.names.users[nick],
          (s, v) => {
            if (v) s.names.users[nick] = v;
            else delete s.names.users[nick];
          },
          true,
        ),
      );
    }
    const input = h('input', {
      class: 'form-control',
      name: 'skin-add-user',
      placeholder: 'Nick',
      spellcheck: 'false',
      maxlength: '20',
      'aria-label': 'Nick to style',
    });
    const add = h('button', { class: 'btn small', type: 'button' }, 'Add');
    const submit = () => {
      const nick = input.value.trim().replace(/^@/, '');
      if (!NICK_RE.test(nick)) {
        this.say('Enter a destiny.gg nick: 3–20 letters, numbers or _.');
        return;
      }
      if (Object.keys(this.skin.names.users).length >= LIMITS.users) {
        this.say(`A skin can style up to ${LIMITS.users} people.`);
        return;
      }
      this.say('');
      this.change(
        (s) => {
          s.names.users[nick.toLowerCase()] ??= {
            color: colorDefault('name'),
            color2: null,
            effect: 'none',
            halo: null,
          };
        },
        true,
        true,
      );
    };
    add.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      }
    });
    out.push(h('div', { class: 'skin-row skin-add-user' }, input, add));
    return out;
  }

  private iconsSection(): HTMLElement[] {
    const out: HTMLElement[] = [];
    for (const { key, label } of ICONS) {
      const custom = this.skin.icons[key];
      const replace = h('button', { class: 'btn small', type: 'button' }, custom ? 'Change' : 'Replace');
      replace.addEventListener(
        'click',
        () =>
          void this.pickImage('icon', (url) =>
            this.change(
              (s) => {
                s.icons[key] = { image: url, tint: s.icons[key]?.tint ?? false };
              },
              true,
              true,
            ),
          ),
      );
      let tint: HTMLElement | null = null;
      let reset: HTMLElement | null = null;
      if (custom) {
        const box = h('input', { type: 'checkbox', name: `icon-tint-${key}`, checked: custom.tint });
        box.addEventListener('change', () =>
          this.change((s) => {
            const ic = s.icons[key];
            if (ic) ic.tint = box.checked;
          }),
        );
        tint = h(
          'label',
          { class: 'skin-tint', title: 'Draw the image’s shape in the button colour (for one-colour icons)' },
          box,
          'Tint',
        );
        reset = h('button', { class: 'skin-icon-btn', type: 'button', title: 'Back to the app’s icon' }, icon('close'));
        reset.addEventListener('click', () =>
          this.change(
            (s) => {
              delete s.icons[key];
            },
            true,
            true,
          ),
        );
      }
      out.push(this.row(h('span', { class: 'skin-icon-label' }, icon(key), label), tint, replace, reset));
    }
    out.push(
      h('p', { class: 'muted small' }, 'PNG, JPEG, WebP or GIF. Square images look best; DGGr shrinks them to 128 px.'),
    );
    return out;
  }

  private textSection(): HTMLElement[] {
    const t = this.skin.text;
    const m = this.skin.motion;
    const size = h(
      'select',
      { class: 'form-control skin-select', name: 'skin-text-size', 'aria-label': 'Text size' },
      h('option', { value: '', selected: t.size === null }, 'Chat setting'),
      Array.from({ length: LIMITS.textSize[1] - LIMITS.textSize[0] + 1 }, (_, i) => LIMITS.textSize[0] + i).map((n) =>
        h('option', { value: String(n), selected: t.size === n }, `${n} px`),
      ),
    );
    size.addEventListener('change', () =>
      this.change((s) => void (s.text.size = size.value ? Number(size.value) : null)),
    );
    const radius = h(
      'select',
      { class: 'form-control skin-select', name: 'skin-radius', 'aria-label': 'Corners' },
      h('option', { value: '', selected: t.radius === null }, 'App default'),
      [0, 2, 4, 6, 8, 10, 12, 16].map((n) =>
        h('option', { value: String(n), selected: t.radius === n }, n === 0 ? 'Square' : `${n} px`),
      ),
    );
    radius.addEventListener('change', () =>
      this.change((s) => void (s.text.radius = radius.value ? Number(radius.value) : null)),
    );
    const emotes = h(
      'select',
      { class: 'form-control skin-select', name: 'skin-emotes-as-text', 'aria-label': 'Emotes' },
      h('option', { value: '', selected: t.emotesAsText === null }, 'Your setting'),
      h('option', { value: 'images', selected: t.emotesAsText === false }, 'As images'),
      h('option', { value: 'text', selected: t.emotesAsText === true }, 'As text'),
    );
    emotes.title =
      'When this skin is picked: show emotes as pictures or as their name. “Your setting” keeps Settings › Show emotes as text.';
    emotes.addEventListener('change', () => {
      const value = emotes.value === '' ? null : emotes.value === 'text';
      void this.change((s) => void (s.text.emotesAsText = value)).then((ok) => {
        if (ok && value !== null && this.skin.text.emotesAsText === value)
          this.chat.bridge.prefs.set('emotesAsText', value);
      });
    });
    const tinted = h('input', { type: 'checkbox', name: 'skin-emote-tint-on', checked: t.emoteTint !== null });
    tinted.title = 'Draw emotes and flair icons in shades of one colour, like a monochrome screen.';
    tinted.addEventListener('change', () =>
      this.change(
        (s) => void (s.text.emoteTint = tinted.checked ? (s.colors.accent ?? colorDefault('accent')) : null),
        true,
        true,
      ),
    );
    const tint = h(
      'span',
      { class: 'skin-color' },
      tinted,
      t.emoteTint === null
        ? null
        : this.colorInput('skin-emote-tint', t.emoteTint, (c, save) =>
            this.change((s) => void (s.text.emoteTint = c), save),
          ),
    );
    const reduced = h('input', { type: 'checkbox', name: 'skin-reduced-motion', checked: m.respectReducedMotion });
    reduced.addEventListener('change', () =>
      this.change((s) => void (s.motion.respectReducedMotion = reduced.checked)),
    );
    return [
      this.heading('Text'),
      this.row(
        'Font',
        this.choices(
          'skin-font',
          FONTS,
          t.font,
          (v) => this.change((s) => void (s.text.font = v), true, true),
          FONT_LABELS,
        ),
      ),
      this.row('Text size', size),
      this.row('Corners', radius),
      this.row('Emotes', emotes),
      this.row('Tint emotes', tint),
      this.heading('Motion'),
      this.row(
        'New messages',
        this.choices('skin-msg-anim', MESSAGE_ANIMS, m.message, (v) =>
          this.change((s) => void (s.motion.message = v), true, true),
        ),
      ),
      this.row(
        'Menus',
        this.choices('skin-menu-anim', MENU_ANIMS, m.menu, (v) =>
          this.change((s) => void (s.motion.menu = v), true, true),
        ),
      ),
      h(
        'label',
        {
          class: 'setting check',
          title: 'Stops the skin’s animations when your system’s “reduce motion” setting is on',
        },
        reduced,
        h('span', null, 'Respect the system’s reduced motion setting'),
      ),
    ];
  }

  private emotesSection(): HTMLElement[] {
    const emotes = this.skin.emotes;
    const out: HTMLElement[] = [];
    for (const e of emotes) {
      const img = h('span', {
        class: 'skin-emote-img',
        style: { backgroundImage: `url(${JSON.stringify(e.image)})`, width: `${e.width}px`, height: `${e.height}px` },
      });
      out.push(
        this.row(
          h('span', { class: 'skin-icon-label' }, img, e.prefix),
          h('span', { class: 'muted small' }, `${e.width}×${e.height}`),
        ),
      );
    }
    if (!emotes.length) out.push(h('p', { class: 'muted' }, 'This skin has no emotes of its own.'));
    out.push(
      h(
        'p',
        { class: 'muted small' },
        'Everyone using DGGr with a skin that has the emote sees it. Other chat clients show the word.',
      ),
      h(
        'p',
        { class: 'muted small' },
        'Adding your own emotes and changing destiny.gg’s emotes is coming in a later version.',
      ),
    );
    return out;
  }
}
