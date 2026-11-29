import type { Chat } from '../../chat';
import { autoFocus, h, icon, touchFirst } from '../dom';
import { emoteElement } from '../messages';
import { Menu } from './base';

export class EmoteMenu extends Menu {
  private search: HTMLInputElement;
  private content: HTMLElement;
  private builtVersion = -1;
  private dirty = true;
  private debounce: ReturnType<typeof setTimeout> | null = null;

  constructor(chat: Chat, button: HTMLElement) {
    super(chat, 'emotes', 'Emotes', { button, className: 'emote-menu' });
    this.search = h('input', {
      type: 'search',
      class: 'form-control',
      placeholder: 'Search emotes',
      spellcheck: 'false',
    });
    this.content = h('div', { class: 'emote-groups' });
    this.body.append(h('div', { class: 'menu-search' }, icon('search'), this.search), this.content);
    this.search.addEventListener('input', () => {
      if (this.debounce) clearTimeout(this.debounce);
      this.debounce = setTimeout(() => this.build(), 100);
    });
    this.search.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const first = this.content.querySelector<HTMLElement>('.emote-item:not(.disabled) .emote');
        if (first?.dataset.emote) this.select(first.dataset.emote);
      }
    });
    this.content.addEventListener('click', (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>('.emote-item');
      if (!item || item.classList.contains('disabled')) return;
      const prefix = item.dataset.emote;
      if (prefix) this.select(prefix);
    });
  }

  invalidate(): void {
    this.dirty = true;
    if (this.visible) this.build();
  }

  protected override onShow(): void {
    if (this.dirty || this.builtVersion !== this.chat.emotes.version) this.build();
    if (!touchFirst()) {
      this.search.focus();
      this.search.select();
    }
  }

  private select(prefix: string): void {
    const value = this.chat.input.el.value.trim();
    this.chat.input.setValue(`${value + (value === '' ? '' : ' ') + prefix} `);
    this.hide();
    autoFocus(this.chat.input.el);
  }

  private build(): void {
    this.dirty = false;
    this.builtVersion = this.chat.emotes.version;
    const term = this.search.value.trim().toLowerCase();
    const reg = this.chat.emotes;
    const user = this.chat.user;
    const favorites = [...this.chat.favoriteEmotes].filter((e) => reg.has(e));
    const groups: HTMLElement[] = [];

    const section = (title: string, prefixes: string[], locked: boolean) => {
      const list = prefixes.filter((p) => !term || p.toLowerCase().includes(term));
      if (!list.length) return;
      const favs = list.filter((p) => favorites.includes(p));
      const rest = list.filter((p) => !favorites.includes(p));
      groups.push(
        h(
          'div',
          { class: 'emote-section' },
          h('h6', { class: 'emote-section-title' }, title, locked ? icon('lock', 'icon lock') : null),
          h(
            'div',
            { class: 'emote-group' },
            [...favs, ...rest].map((p) => this.item(p, favs.includes(p), locked)),
          ),
        ),
      );
    };

    if (favorites.length && !term) {
      groups.push(
        h(
          'div',
          { class: 'emote-section' },
          h('h6', { class: 'emote-section-title' }, 'Favorites'),
          h(
            'div',
            { class: 'emote-group' },
            favorites.map((p) => this.item(p, true, !reg.canUse(user, reg.get(p)!))),
          ),
        ),
      );
    }
    // The skin's own emotes (only this user sees them as images).
    const skinEmotes = new Set(reg.all.filter((e) => e.provider === 'skin').map((e) => e.prefix));
    section('Skin emotes', [...skinEmotes], false);
    for (const tier of reg.tiers) {
      const prefixes = reg.prefixesForTier(tier).filter((p) => !skinEmotes.has(p));
      section(
        tier === 0 ? 'All users' : `Tier ${tier} subscribers`,
        prefixes,
        tier > user.subTier && !user.isPrivileged(),
      );
    }
    const patreon = reg.patreonPrefixes;
    if (patreon.length) section('Patreon members', patreon, !user.patreonMember && !user.isPrivileged());
    if (!groups.length) groups.push(h('p', { class: 'empty' }, term ? 'No emotes match.' : 'Emotes are loading…'));
    this.content.replaceChildren(...groups);
  }

  private item(prefix: string, favorite: boolean, disabled: boolean): HTMLElement {
    const emote = emoteElement(prefix, this.chat.emotes, 'span');
    if (disabled) emote.classList.add('disabled');
    return h(
      'div',
      {
        class: ['emote-item', favorite && 'favorite-emote', disabled && 'disabled'],
        title: prefix,
        dataset: { emote: prefix },
      },
      emote,
    );
  }
}
