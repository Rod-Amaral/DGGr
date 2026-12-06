// Adapted in part (user-list sections) from destinygg/chat-gui by destiny.gg,
// CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). See LICENSE.md.

import type { Chat } from '../../chat';
import type { UserData } from '../../core/protocol';
import { ChatUser } from '../../core/user';
import { autoFocus, h, icon } from '../dom';
import { flairIcons } from '../messages';
import { Menu } from './base';

const SECTIONS: { name: string; flairs: string[]; force?: boolean }[] = [
  { name: 'Admin', flairs: ['admin'] },
  { name: 'Moderator', flairs: ['moderator'] },
  { name: 'Broadcaster', flairs: ['flair12'] },
  { name: 'Vip', flairs: ['vip'] },
  { name: 'Trusted User', flairs: ['flair4'] },
  { name: 'Contributor', flairs: ['flair5', 'flair16'] },
  { name: 'Subscriber Tier 5', flairs: ['flair42'] },
  { name: 'Subscriber Tier 4', flairs: ['flair8'] },
  { name: 'Subscriber Tier 3', flairs: ['flair3'] },
  { name: 'Subscriber Tier 2', flairs: ['flair1'] },
  { name: 'Subscriber Tier 1', flairs: ['flair13'] },
  { name: 'User', flairs: [] },
  { name: 'Bot', flairs: ['bot', 'flair11'], force: true },
];

const FLAIR_ORDER = SECTIONS.flatMap((s) => s.flairs);
const FLAIR_SECTION = new Map(SECTIONS.flatMap((s) => s.flairs.map((f) => [f, s] as const)));

export function sectionFor(features: string[]): string {
  let best = FLAIR_ORDER.length + 1;
  for (const f of features) {
    const index = FLAIR_ORDER.indexOf(f);
    if (index < 0) continue;
    if (FLAIR_SECTION.get(f)?.force) return FLAIR_SECTION.get(f)!.name;
    if (index < best) best = index;
  }
  const flair = FLAIR_ORDER[best];
  return flair ? FLAIR_SECTION.get(flair)!.name : 'User';
}

/** Everyone in chat, grouped by role and sub tier. */
export class UserListMenu extends Menu {
  private present = new Map<string, UserData>();
  private search: HTMLInputElement;
  private list: HTMLElement;
  private count: HTMLElement;
  private dirty = true;

  constructor(chat: Chat, button: HTMLElement) {
    super(chat, 'users', 'Users', { button, className: 'user-list-menu' });
    this.count = h('span', { class: 'user-count' });
    this.el.querySelector('.menu-header h5')?.append(' ', this.count);
    this.search = h('input', {
      type: 'search',
      class: 'form-control',
      placeholder: 'Search users',
      spellcheck: 'false',
    });
    this.list = h('div', { class: 'user-sections' });
    this.body.append(h('div', { class: 'menu-search' }, icon('search'), this.search), this.list);
    this.search.addEventListener('input', () => this.render());
    this.list.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const entry = t.closest<HTMLElement>('.user-entry');
      if (!entry) return;
      const nick = entry.dataset.username!;
      if (t.closest('.whisper-btn')) {
        this.chat.openConversation(entry.dataset.nick ?? nick);
        this.hide();
      } else if (t.classList.contains('flair')) {
        this.chat.focus.toggleFocus(t.dataset.flair ?? '', true);
      } else {
        this.chat.focus.toggleFocus(nick);
      }
    });
    this.list.addEventListener('contextmenu', (e) => {
      const entry = (e.target as HTMLElement).closest<HTMLElement>('.user-entry');
      if (!entry) return;
      e.preventDefault();
      this.chat.menus.get('user-info')?.open(entry.dataset.nick ?? '', null, e.clientX, e.clientY);
    });
  }

  setAll(users: UserData[]): void {
    this.present = new Map(users.filter((u) => u && u.nick).map((u) => [String(u.nick).toLowerCase(), u]));
    this.changed();
  }

  applyDelta(joined: UserData[], removed: UserData[]): void {
    let changed = false;
    for (const u of removed) {
      if (u?.nick && this.present.delete(String(u.nick).toLowerCase())) changed = true;
    }
    for (const u of joined) {
      if (!u?.nick) continue;
      this.present.set(String(u.nick).toLowerCase(), u);
      changed = true;
    }
    if (changed) this.changed();
  }

  updateUser(user: UserData): void {
    const nick = String(user?.nick ?? '').toLowerCase();
    if (!nick || !this.present.has(nick)) return;
    this.present.set(nick, user);
    this.changed();
  }

  override redraw(): void {
    this.changed();
  }

  get size(): number {
    return this.present.size;
  }

  private changed(): void {
    this.dirty = true;
    this.count.textContent = `(${this.present.size})`;
    if (this.visible) this.render();
  }

  protected override onShow(): void {
    if (this.dirty) this.render();
    autoFocus(this.search);
  }

  private render(): void {
    this.dirty = false;
    const term = this.search.value.trim().toLowerCase();
    const groups = new Map<string, ChatUser[]>();
    for (const data of this.present.values()) {
      const user = this.chat.users.get(String(data.nick).toLowerCase()) ?? new ChatUser(data);
      if (term && !user.username.includes(term)) continue;
      const section = sectionFor(user.features);
      if (!groups.has(section)) groups.set(section, []);
      groups.get(section)!.push(user);
    }
    const out: HTMLElement[] = [];
    let shown = 0;
    for (const s of SECTIONS) {
      const users = groups.get(s.name);
      if (!users?.length) continue;
      users.sort((a, b) => (a.username < b.username ? -1 : a.username > b.username ? 1 : 0));
      shown += users.length;
      // Rendering thousands of rows is slow; cap the plain "User" section unless searching.
      const limit = !term && s.name === 'User' ? 500 : users.length;
      out.push(
        h(
          'div',
          { class: 'section', dataset: { section: s.name } },
          h('p', { class: 'title' }, `${s.name} (${users.length})`),
          h(
            'div',
            { class: 'users' },
            users.slice(0, limit).map((u) => this.entry(u)),
            limit < users.length
              ? h('p', { class: 'muted small' }, `…and ${users.length - limit} more. Search to find someone.`)
              : null,
          ),
        ),
      );
    }
    if (!shown) out.push(h('p', { class: 'empty' }, term ? 'No users match.' : 'Nobody here yet.'));
    this.list.replaceChildren(...out);
  }

  private entry(user: ChatUser): HTMLElement {
    const color = this.chat.flairs.colorFlair(user);
    const canWhisper = this.chat.authenticated && user.username !== this.chat.user.username;
    // The same classes a chat line has (flairs, tagged, own), so skin name styles apply here too.
    const tagged = this.chat.taggedNicks.has(user.username);
    const own = !!this.chat.user.username && user.username === this.chat.user.username;
    return h(
      'div',
      {
        class: ['user-entry', ...user.features, tagged && 'msg-tagged', own && 'msg-own'],
        dataset: { username: user.username, nick: user.displayName },
      },
      flairIcons(user, this.chat),
      h('span', { class: ['user', color?.name] }, user.displayName),
      canWhisper
        ? h('button', { class: 'whisper-btn', type: 'button', title: `Whisper ${user.displayName}` }, icon('message'))
        : null,
    );
  }
}
