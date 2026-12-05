// Skins in the running app: which one is in use, the user's own skins (files
// on the device, through the bridge), and applying a skin: its generated
// stylesheet, the background layer behind the chat, and its emotes.
// The skin in use is an app-only preference (AppPrefs.skin), never synced to
// destiny.gg (AGENTS.md rule 5).

import type { Chat } from '../chat';
import type { Emote, EmoteProvider } from '../core/emotes/registry';
import { BUILTIN_SKINS, builtinSkin, DEFAULT_SKIN_ID, isBuiltinSkin } from '../core/skins/builtins';
import { EMOTE_TINT_FILTER, emoteTintMatrix, skinCss } from '../core/skins/css';
import { cloneSkin, color, newSkinId, parseSkinText, serializeSkin, uniqueName, type Skin } from '../core/skins/model';
import { skinFileName } from '../../shared/skin-files';
import { h } from './dom';
import { stillBackground } from './skin-images';
import { DigitalRain } from './skin-rain';

/** Small copy of the last skin's CSS (without images), applied before the skins load: no flash of the default look. */
const CACHE_KEY = 'dggr.skin.cache';
const MAX_CACHE = 200 * 1024;
const SVG_NS = 'http://www.w3.org/2000/svg';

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

interface SkinEditResult {
  ok: boolean;
  copied?: string;
}

interface BuiltinEdit {
  draft: Skin;
  next: Skin | null;
  write?: Promise<SkinEditResult>;
}

export class SkinManager {
  private userSkins: Skin[] = [];
  private pendingSkins = new Set<Skin>();
  private deletingSkins = new Set<string>();
  private current: Skin = cloneSkin(BUILTIN_SKINS[0]!);
  private preview: Skin | null = null;
  private builtinEdit: BuiltinEdit | null = null;
  private selectionId = 0;
  private readonly style: HTMLStyleElement;
  private readonly layer: HTMLElement;
  private readonly art = h('div', { class: 'skin-bg-art' });
  private stillSource: string | null = null;
  private stillUrl: string | null = null;
  private rain: DigitalRain | null = null;
  private readonly tintMatrix: SVGElement;
  private listeners = new Set<() => void>();
  private loaded = false;
  private diskSyncTimer: ReturnType<typeof setTimeout> | undefined;
  /** The skin the user chose (AppPrefs.skin), which may be one this window hasn't read yet. */
  private chosenId: string | null = null;
  private reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

  constructor(
    private readonly chat: Chat,
    readonly emoteProvider: SkinEmoteProvider,
  ) {
    this.style = h('style', { id: 'skin-style' });
    // After every other stylesheet in <head> at this point; remote emote/flair
    // sheets added later are beaten by specificity / !important where it matters.
    document.head.append(this.style);
    this.layer = h('div', { id: 'skin-bg', 'aria-hidden': 'true' }, this.art);
    document.body.prepend(this.layer);
    // Effects drawn over the whole app (the CRT screen's scanlines and tube edge).
    // Hidden unless the skin's CSS shows it; never takes clicks.
    document.body.append(h('div', { id: 'skin-fx', 'aria-hidden': 'true' }));
    // The emote tint's SVG filter. Always in the page, so the cached CSS applied
    // below never points at a filter that isn't there yet; apply() sets its colour.
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('style', 'position: absolute');
    const filter = document.createElementNS(SVG_NS, 'filter');
    filter.setAttribute('id', EMOTE_TINT_FILTER);
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    this.tintMatrix = document.createElementNS(SVG_NS, 'feColorMatrix');
    this.tintMatrix.setAttribute('type', 'matrix');
    this.tintMatrix.setAttribute('values', emoteTintMatrix(this.cachedTint() ?? '#ffffff'));
    filter.appendChild(this.tintMatrix);
    svg.appendChild(filter);
    document.body.append(svg);
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as { css?: unknown } | null;
      if (cached && typeof cached.css === 'string') this.style.textContent = cached.css;
    } catch {
      /* no cache */
    }
    this.reducedMotion?.addEventListener('change', () =>
      this.applyBackground(this.preview ?? this.builtinEdit?.draft ?? this.current),
    );
    this.watchNewMessages();
  }

  /** The emote tint stored with the start-up CSS cache, checked like a skin colour. */
  private cachedTint(): string | null {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as { tint?: unknown } | null;
      return color(cached?.tint);
    } catch {
      return null;
    }
  }

  /** Reads the user's skins and applies the chosen one. */
  async load(): Promise<void> {
    const [prefs, texts] = await Promise.all([
      this.chat.bridge.prefs.get().catch(() => null),
      this.chat.bridge.skins.list().catch(() => [] as string[]),
    ]);
    this.userSkins = this.parseUserSkins(texts);
    this.loaded = true;
    // Both skin pickers change this manager directly, and only the main window saves its
    // choice (extra windows keep their own skin). Read the preference at startup only, so
    // a delayed preference broadcast can't move the selection back during an edit.
    this.chosenId = prefs?.skin ?? DEFAULT_SKIN_ID;
    this.activate(this.chosenId, false);
    this.chat.bridge.skins.onChanged?.(() => {
      clearTimeout(this.diskSyncTimer);
      this.diskSyncTimer = setTimeout(() => void this.syncFromDisk(), 150);
    });
  }

  private parseUserSkins(texts: string[]): Skin[] {
    const skins: Skin[] = [];
    const ids = new Set(BUILTIN_SKINS.map((s) => s.id));
    for (const text of texts) {
      const parsed = parseSkinText(text);
      if (!parsed.ok || !parsed.skin.id || ids.has(parsed.skin.id)) continue;
      ids.add(parsed.skin.id);
      skins.push(parsed.skin);
    }
    return skins.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Another chat window saved or removed a skin file: list its skins here too,
   * and show its edits if this window uses that skin. An edit of a built-in in
   * progress here is left alone.
   */
  private async syncFromDisk(): Promise<void> {
    const texts = await this.chat.bridge.skins.list().catch(() => null);
    if (!texts) return;
    this.userSkins = this.parseUserSkins(texts);
    // The choice can arrive before the new skin's file is read here: use it now.
    const chosen = this.chosenId ?? this.current.id;
    if (!this.builtinEdit && (chosen !== this.current.id || !this.isBuiltin(chosen))) this.activate(chosen, false);
    else this.emit();
  }

  get isLoaded(): boolean {
    return this.loaded;
  }

  get active(): Skin {
    return this.current;
  }

  get selectionRevision(): number {
    return this.selectionId;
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
    this.selectionId += 1;
    this.preview = null;
    this.builtinEdit = null;
    // Built-ins are shared objects: use a copy, so nothing can change them.
    this.current = this.isBuiltin(skin.id) ? cloneSkin(skin) : skin;
    if (save) this.chosenId = this.current.id;
    // An extra window's skin is its own and isn't saved (nor the emotes-as-text default that comes with it).
    if (save && !this.chat.isExtraWindow) {
      this.chat.bridge.prefs.setSkin(this.current.id);
      // Picking a skin applies its emotes-as-text default, if it has one; the user can still flip it after.
      if (this.current.text.emotesAsText !== null)
        this.chat.bridge.prefs.set('emotesAsText', this.current.text.emotesAsText);
    }
    this.apply();
  }

  /** Applies the skin in use: stylesheet, background, emotes. */
  apply(skin = this.current): void {
    this.style.textContent = skinCss(skin);
    this.tintMatrix.setAttribute('values', emoteTintMatrix(skin.text.emoteTint ?? '#ffffff'));
    this.applyBackground(skin);
    this.applyEmotes(skin);
    if (skin !== this.current) return; // A live preview must not change the saved skin or the picker.
    // The start-up cache is the main window's skin.
    if (!this.chat.isExtraWindow) this.cacheCss(skin);
    document.documentElement.dataset.skin = skin.id;
    this.emit();
  }

  private cacheCss(skin: Skin): void {
    try {
      const css = skinCss(skin, { images: false });
      if (css.length <= MAX_CACHE)
        localStorage.setItem(CACHE_KEY, JSON.stringify({ id: skin.id, css, tint: skin.text.emoteTint }));
    } catch {
      /* storage full or unavailable: only costs a flash on start */
    }
  }

  private applyBackground(skin: Skin): void {
    const bg = skin.background;
    const still = skin.motion.respectReducedMotion && !!this.reducedMotion?.matches;
    const image = still && bg.kind === 'image' && /^data:image\/(gif|png|webp);/.test(bg.image ?? '') ? bg.image : null;
    if (image !== this.stillSource) {
      this.stillSource = image;
      this.art.style.backgroundImage = image ? 'none' : '';
      if (this.stillUrl) URL.revokeObjectURL(this.stillUrl);
      this.stillUrl = null;
      if (image) {
        void stillBackground(image)
          .then((blob) => {
            if (!blob || this.stillSource !== image || this.stillUrl) return;
            this.stillUrl = URL.createObjectURL(blob);
            this.art.style.backgroundImage = `url("${this.stillUrl}")`;
          })
          .catch(() => {}); // If decoding fails, leave the plain chat background.
      }
    }
    if (bg.kind !== 'rain') {
      this.rain?.destroy();
      this.rain = null;
      return;
    }
    this.rain ??= new DigitalRain(this.layer);
    this.rain.configure(bg.rainColor, bg.rainSpeed, still);
  }

  private applyEmotes(skin: Skin): void {
    const previous = this.emoteProvider.emotes;
    const creator = `${skin.name} skin`;
    if (
      skin.emotes.length === previous.length &&
      skin.emotes.every((emote, i) => {
        const old = previous[i]!;
        return (
          old.prefix === emote.prefix &&
          old.creator === creator &&
          old.image?.width === emote.width &&
          old.image.height === emote.height &&
          old.image.url === emote.image
        );
      })
    ) {
      return;
    }
    this.emoteProvider.emotes = skin.emotes.map((e) => ({
      prefix: e.prefix,
      provider: 'skin',
      render: 'image',
      image: { url: e.image, width: e.width, height: e.height },
      minimumSubTier: 0,
      patreonOnly: false,
      creator,
      twitch: false,
    }));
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

  discardPreview(): void {
    if (!this.preview) return;
    this.preview = null;
    this.apply(this.builtinEdit?.draft ?? this.current);
  }

  /**
   * Changes the skin in use. A built-in's first edit previews a copy and
   * selects it only once the file has been written.
   */
  async update(change: (skin: Skin) => void, save = true): Promise<SkinEditResult> {
    const current = this.current;
    if (this.deletingSkins.has(current.id)) return { ok: false };
    if (!save) {
      // Picker input is provisional. Keep it out of the active skin, cache and any later save.
      const preview = (this.preview ??= cloneSkin(this.builtinEdit?.draft ?? current));
      change(preview);
      this.apply(preview);
      return { ok: true };
    }
    this.preview = null;
    if (!this.isBuiltin(current.id)) {
      change(current);
      this.apply();
      return { ok: await this.persist(current) };
    }
    const edit = (this.builtinEdit ??= { draft: this.copyOf(current, `${current.name} copy`), next: null });
    change(edit.draft);
    this.apply(edit.draft);
    edit.next = cloneSkin(edit.draft);
    if (!edit.write) {
      this.pendingSkins.add(edit.draft);
      edit.write = this.saveEditedCopy(edit);
    }
    return edit.write;
  }

  private async saveEditedCopy(edit: BuiltinEdit): Promise<SkinEditResult> {
    let saved: Skin | null = null;
    let ok = false;
    // Edits during the first write belong to the same copy, with the latest finished edit written last.
    while (edit.next) {
      const next = edit.next;
      edit.next = null;
      ok = await this.persist(next);
      if (ok) saved = next;
    }
    this.pendingSkins.delete(edit.draft);
    const stillEditing = this.builtinEdit === edit;
    if (stillEditing) {
      this.builtinEdit = null;
      this.preview = null;
    }
    if (saved) {
      this.userSkins.push(saved);
      if (stillEditing) {
        this.current = saved;
        // Keep the new copy selected when another window changes the skin files.
        this.chosenId = saved.id;
        if (!this.chat.isExtraWindow) this.chat.bridge.prefs.setSkin(saved.id);
      } else this.emit();
    }
    if (stillEditing) this.apply();
    return { ok, copied: saved?.name };
  }

  private copyOf(skin: Skin, name: string): Skin {
    const copy = cloneSkin(skin);
    copy.base = this.isBuiltin(skin.id) ? skin.id : skin.base;
    return this.identifyNewSkin(copy, name);
  }

  private identifyNewSkin(skin: Skin, name: string): Skin {
    const taken = [...this.all, ...this.pendingSkins];
    if (this.builtinEdit) taken.push(this.builtinEdit.draft);
    skin.id = newSkinId(taken.map((s) => s.id));
    skin.name = uniqueName(
      name,
      taken.map((s) => s.name),
    );
    return skin;
  }

  async persist(skin: Skin): Promise<boolean> {
    const ok = await this.chat.bridge.skins.save(skin.id, serializeSkin(skin)).catch(() => false);
    if (!ok) this.chat.error(`Couldn’t save the skin “${skin.name}” on this device.`);
    return ok;
  }

  /** A new skin (a copy of Default), selected after saving. */
  async create(): Promise<Skin | null> {
    const skin = this.copyOf(BUILTIN_SKINS[0]!, 'My skin');
    return this.addAndUse(skin);
  }

  async duplicate(id: string): Promise<Skin | null> {
    const src = this.get(id);
    if (!src) return null;
    return this.addAndUse(this.copyOf(src, `${src.name} copy`));
  }

  private async addAndUse(skin: Skin): Promise<Skin | null> {
    const selection = ++this.selectionId;
    this.pendingSkins.add(skin);
    const ok = await this.persist(skin);
    this.pendingSkins.delete(skin);
    if (!ok) return null;
    this.userSkins.push(skin);
    if (selection === this.selectionId) this.activate(skin.id);
    else this.emit();
    return skin;
  }

  rename(id: string, name: string): void {
    const skin = this.userSkins.find((s) => s.id === id);
    if (!skin || this.deletingSkins.has(id)) return;
    const others = this.all.filter((s) => s.id !== id).map((s) => s.name);
    skin.name = uniqueName(name, others);
    void this.persist(skin);
    if (skin === this.current) this.applyEmotes(skin);
    this.emit();
  }

  async remove(id: string): Promise<boolean> {
    if (this.isBuiltin(id) || this.deletingSkins.has(id)) return false;
    if (!this.userSkins.some((skin) => skin.id === id)) return true;
    this.deletingSkins.add(id);
    // An edit made while the file is being removed could recreate the file.
    const removed = await this.chat.bridge.skins.remove(id).catch(() => false);
    this.deletingSkins.delete(id);
    if (!removed) return false;
    this.userSkins = this.userSkins.filter((s) => s.id !== id);
    if (this.current.id === id) this.activate(DEFAULT_SKIN_ID);
    else this.emit();
    return true;
  }

  /** Adds a skin from file text. It always gets a new id, so it never replaces one. */
  async importText(text: string): Promise<{ skin: Skin; dropped: string[] } | { error: string }> {
    const parsed = parseSkinText(text);
    if (!parsed.ok) return { error: parsed.error };
    const skin = parsed.skin;
    // Built-in exports carry their original id and a null base. Keep their reset target when assigning the copy's id.
    if (!skin.base || !this.isBuiltin(skin.base)) skin.base = this.isBuiltin(skin.id) ? skin.id : null;
    this.identifyNewSkin(skin, skin.name);
    if (!(await this.addAndUse(skin))) return { error: `Couldn’t save the skin “${skin.name}” on this device.` };
    return { skin, dropped: parsed.dropped };
  }

  async exportSkin(id: string): Promise<boolean> {
    const skin = this.get(id);
    if (!skin) return false;
    const copy = cloneSkin(skin);
    return this.chat.bridge.skins.exportFile(skinFileName(copy.name), serializeSkin(copy)).catch(() => false);
  }

  /** Puts one part of the skin in use back the way its built-in skin has it. */
  resetSection(section: SkinSection): Promise<SkinEditResult> {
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
