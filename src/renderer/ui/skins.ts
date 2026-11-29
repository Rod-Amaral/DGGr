// Skins in the running app: which one is in use, the user's own skins (files
// on the device, through the bridge), and applying a skin: its generated
// stylesheet, the background layer behind the chat, and its emotes.
// The skin in use is an app-only preference (AppPrefs.skin), never synced to
// destiny.gg (AGENTS.md rule 5).

import type { Chat } from '../chat';
import type { Emote, EmoteProvider } from '../core/emotes/registry';
import { BUILTIN_SKINS, builtinSkin, DEFAULT_SKIN_ID, isBuiltinSkin } from '../core/skins/builtins';
import { skinCss } from '../core/skins/css';
import { cloneSkin, newSkinId, parseSkinText, serializeSkin, uniqueName, type Skin } from '../core/skins/model';
import { skinFileName } from '../../shared/skin-files';
import { h } from './dom';
import { DigitalRain } from './skin-rain';

/** Small copy of the last skin's CSS (without images), applied before the skins load: no flash of the default look. */
const CACHE_KEY = 'dggr.skin.cache';
const MAX_CACHE = 200 * 1024;

/** The skin's emotes, for the emote registry. Added before destiny.gg's, so an emote code destiny.gg uses keeps its emote. */
export class SkinEmoteProvider implements EmoteProvider {
  readonly id = 'skin';
  emotes: Emote[] = [];

  load(): Promise<Emote[]> {
    return Promise.resolve(this.emotes);
  }

  stylesheets(): string[] {
    return [];
  }
}

export type SkinSection = 'colors' | 'background' | 'names' | 'icons' | 'text' | 'emotes';

export class SkinManager {
  private userSkins: Skin[] = [];
  private current: Skin = cloneSkin(BUILTIN_SKINS[0]!);
  private readonly style: HTMLStyleElement;
  private readonly layer: HTMLElement;
  private rain: DigitalRain | null = null;
  private listeners = new Set<() => void>();
  private loaded = false;
  private reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

  constructor(
    private readonly chat: Chat,
    readonly emoteProvider: SkinEmoteProvider,
  ) {
    this.style = h('style', { id: 'skin-style' });
    // After every other stylesheet in <head> at this point; remote emote/flair
    // sheets added later are beaten by specificity / !important where it matters.
    document.head.append(this.style);
    this.layer = h('div', { id: 'skin-bg', 'aria-hidden': 'true' }, h('div', { class: 'skin-bg-art' }));
    document.body.prepend(this.layer);
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as { css?: unknown } | null;
      if (cached && typeof cached.css === 'string') this.style.textContent = cached.css;
    } catch {
      /* no cache */
    }
    this.reducedMotion?.addEventListener('change', () => this.applyBackground());
    this.watchNewMessages();
  }

  /** Reads the user's skins and applies the chosen one. */
  async load(): Promise<void> {
    const [prefs, texts] = await Promise.all([
      this.chat.bridge.prefs.get().catch(() => null),
      this.chat.bridge.skins.list().catch(() => [] as string[]),
    ]);
    const skins: Skin[] = [];
    const ids = new Set(BUILTIN_SKINS.map((s) => s.id));
    for (const text of texts) {
      const parsed = parseSkinText(text);
      if (!parsed.ok || !parsed.skin.id || ids.has(parsed.skin.id)) continue;
      ids.add(parsed.skin.id);
      skins.push(parsed.skin);
    }
    this.userSkins = skins.sort((a, b) => a.name.localeCompare(b.name));
    this.loaded = true;
    this.activate(prefs?.skin ?? DEFAULT_SKIN_ID, false);
    this.chat.bridge.prefs.onChanged((p) => {
      if (p.skin !== this.current.id) this.activate(p.skin, false);
    });
  }

  get isLoaded(): boolean {
    return this.loaded;
  }

  get active(): Skin {
    return this.current;
  }

  get all(): Skin[] {
    return [...BUILTIN_SKINS, ...this.userSkins];
  }

  get(id: string): Skin | undefined {
    return this.all.find((s) => s.id === id);
  }

  isBuiltin(id: string): boolean {
    return isBuiltinSkin(id);
  }

  /** The built-in skin a skin started from (what "Reset" goes back to). */
  baseOf(skin: Skin): Skin {
    return builtinSkin(skin.base) ?? builtinSkin(skin.id) ?? BUILTIN_SKINS[0]!;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const l of [...this.listeners]) l();
  }

  /** Switches skin. `save`: remember it as the user's choice. */
  activate(id: string, save = true): void {
    const skin = this.get(id) ?? this.get(DEFAULT_SKIN_ID)!;
    // Built-ins are shared objects: use a copy, so nothing can change them.
    this.current = this.isBuiltin(skin.id) ? cloneSkin(skin) : skin;
    if (save) {
      this.chat.bridge.prefs.setSkin(this.current.id);
      // Picking a skin applies its emotes-as-text default, if it has one; the user can still flip it after.
      if (this.current.text.emotesAsText !== null)
        this.chat.bridge.prefs.set('emotesAsText', this.current.text.emotesAsText);
    }
    this.apply();
  }

  /** Applies the skin in use: stylesheet, background, emotes. */
  apply(): void {
    const skin = this.current;
    this.style.textContent = skinCss(skin);
    this.applyBackground();
    this.applyEmotes();
    try {
      const css = skinCss(skin, { images: false });
      if (css.length <= MAX_CACHE) localStorage.setItem(CACHE_KEY, JSON.stringify({ id: skin.id, css }));
    } catch {
      /* storage full or unavailable: only costs a flash on start */
    }
    document.documentElement.dataset.skin = skin.id;
    this.emit();
  }

  private applyBackground(): void {
    const bg = this.current.background;
    if (bg.kind !== 'rain') {
      this.rain?.destroy();
      this.rain = null;
      return;
    }
    this.rain ??= new DigitalRain(this.layer);
    const still = this.current.motion.respectReducedMotion && !!this.reducedMotion?.matches;
    this.rain.configure(bg.rainColor, bg.rainSpeed, still);
  }

  private applyEmotes(): void {
    const emotes: Emote[] = this.current.emotes.map((e) => ({
      prefix: e.prefix,
      provider: 'skin',
      render: 'image',
      image: { url: e.image, width: e.width, height: e.height },
      minimumSubTier: 0,
      patreonOnly: false,
      creator: `${this.current.name} skin`,
      twitch: false,
    }));
    const key = (list: Emote[]) => list.map((e) => `${e.prefix}:${e.image?.url.length}:${e.image?.width}`).join(' ');
    if (key(emotes) === key(this.emoteProvider.emotes)) return;
    this.emoteProvider.emotes = emotes;
    this.chat.onSkinEmotesChanged();
  }

  /**
   * New messages get a class for the skin's "new message" animation. Not the
   * lines a window gets in bulk (history, reloads): those would all animate.
   */
  private watchNewMessages(): void {
    const observer = new MutationObserver((records) => {
      if (this.current.motion.message === 'none') return;
      const added: HTMLElement[] = [];
      for (const r of records) {
        for (const n of r.addedNodes) {
          if (
            n instanceof HTMLElement &&
            n.classList.contains('msg-chat') &&
            n.parentElement?.classList.contains('chat-lines')
          ) {
            added.push(n);
          }
        }
      }
      if (added.length === 0 || added.length > 3) return;
      for (const el of added) {
        el.classList.add('skin-enter');
        el.addEventListener('animationend', () => el.classList.remove('skin-enter'), { once: true });
      }
    });
    observer.observe(this.chat.layout.output, { childList: true, subtree: true });
  }

  // -------------------------------------------------------------------------
  // Editing
  // -------------------------------------------------------------------------

  /**
   * Changes the skin in use. A built-in skin is copied first (built-ins never
   * change), and the copy becomes the skin in use. `save`: write it to the
   * device now (on a finished change; live previews while dragging pass false).
   * Returns the name of the copy when one was made.
   */
  update(change: (skin: Skin) => void, save = true): string | null {
    let copied: string | null = null;
    if (this.isBuiltin(this.current.id)) {
      const copy = this.copyOf(this.current, `${this.current.name} copy`);
      this.userSkins.push(copy);
      this.current = copy;
      this.chat.bridge.prefs.setSkin(copy.id);
      copied = copy.name;
      save = true;
    }
    change(this.current);
    this.apply();
    if (save) void this.persist(this.current);
    return copied;
  }

  private copyOf(skin: Skin, name: string): Skin {
    const copy = cloneSkin(skin);
    copy.id = newSkinId(this.all.map((s) => s.id));
    copy.name = uniqueName(
      name,
      this.all.map((s) => s.name),
    );
    copy.base = this.isBuiltin(skin.id) ? skin.id : skin.base;
    return copy;
  }

  async persist(skin: Skin): Promise<boolean> {
    const ok = await this.chat.bridge.skins.save(skin.id, serializeSkin(skin)).catch(() => false);
    if (!ok) this.chat.error(`Couldn’t save the skin “${skin.name}” on this device.`);
    return ok;
  }

  /** A new skin (a copy of Default), in use straight away. */
  async create(): Promise<Skin> {
    const skin = this.copyOf(BUILTIN_SKINS[0]!, 'My skin');
    return this.addAndUse(skin);
  }

  async duplicate(id: string): Promise<Skin | null> {
    const src = this.get(id);
    if (!src) return null;
    return this.addAndUse(this.copyOf(src, `${src.name} copy`));
  }

  private async addAndUse(skin: Skin): Promise<Skin> {
    this.userSkins.push(skin);
    await this.persist(skin);
    this.activate(skin.id);
    return skin;
  }

  rename(id: string, name: string): void {
    const skin = this.userSkins.find((s) => s.id === id);
    if (!skin) return;
    const others = this.all.filter((s) => s.id !== id).map((s) => s.name);
    skin.name = uniqueName(name, others);
    void this.persist(skin);
    this.emit();
  }

  async remove(id: string): Promise<void> {
    if (this.isBuiltin(id)) return;
    this.userSkins = this.userSkins.filter((s) => s.id !== id);
    await this.chat.bridge.skins.remove(id).catch(() => {});
    if (this.current.id === id) this.activate(DEFAULT_SKIN_ID);
    else this.emit();
  }

  /** Adds a skin from file text. It always gets a new id, so it never replaces one. */
  async importText(text: string): Promise<{ skin: Skin; dropped: string[] } | { error: string }> {
    const parsed = parseSkinText(text);
    if (!parsed.ok) return { error: parsed.error };
    const skin = parsed.skin;
    skin.id = newSkinId(this.all.map((s) => s.id));
    skin.name = uniqueName(
      skin.name,
      this.all.map((s) => s.name),
    );
    if (skin.base && !this.isBuiltin(skin.base)) skin.base = null;
    await this.addAndUse(skin);
    return { skin, dropped: parsed.dropped };
  }

  async exportSkin(id: string): Promise<boolean> {
    const skin = this.get(id);
    if (!skin) return false;
    const copy = cloneSkin(skin);
    return this.chat.bridge.skins.exportFile(skinFileName(copy.name), serializeSkin(copy)).catch(() => false);
  }

  /** Puts one part of the skin in use back the way its built-in skin has it. */
  resetSection(section: SkinSection): string | null {
    const base = cloneSkin(this.baseOf(this.current));
    return this.update((skin) => {
      if (section === 'colors') skin.colors = base.colors;
      else if (section === 'background') skin.background = base.background;
      else if (section === 'names') skin.names = base.names;
      else if (section === 'icons') skin.icons = base.icons;
      else if (section === 'text') {
        skin.text = base.text;
        skin.motion = base.motion;
      } else skin.emotes = base.emotes;
    });
  }
}
