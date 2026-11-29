import type { Chat } from '../../chat';
import type { ConversationPage } from '../../core/api';
import { dayjs, toTime } from '../../core/time';
import { autoFocus, h, icon } from '../dom';
import { Menu } from './base';

/** Whisper conversations (from the destiny.gg inbox API) with unread counts. */
export class WhisperMenu extends Menu {
  unreadTotal = 0;
  private order: string[] = [];
  private cursor: ConversationPage['nextPageOffset'] = null;
  private more = false;
  private loaded = false;
  private loading = false;
  private searchTerm = '';
  private searchResults: string[] = [];
  private searchCursor: ConversationPage['nextPageOffset'] = null;
  private searchMore = false;
  private search: HTMLInputElement;
  private list: HTMLElement;
  private loadMoreBtn: HTMLButtonElement;
  private debounce: ReturnType<typeof setTimeout> | null = null;

  constructor(chat: Chat, button: HTMLElement) {
    super(chat, 'whispers', 'Whispers', { button, className: 'whisper-menu' });
    this.search = h('input', {
      type: 'search',
      class: 'form-control',
      placeholder: 'Search conversations',
      spellcheck: 'false',
    });
    this.list = h('ul', { class: 'conversations' });
    this.loadMoreBtn = h('button', { class: 'btn load-more', type: 'button', hidden: true }, 'Load more');
    const inbox = h('button', { class: 'link-btn', type: 'button' }, 'Open inbox on destiny.gg', icon('external'));
    inbox.addEventListener('click', () => chat.bridge.openDggPage(`${chat.config.dggOrigin}/profile/messages`));
    this.body.append(
      h('div', { class: 'menu-search' }, icon('search'), this.search),
      this.list,
      this.loadMoreBtn,
      inbox,
    );

    this.search.addEventListener('input', () => {
      if (this.debounce) clearTimeout(this.debounce);
      this.debounce = setTimeout(() => void this.runSearch(), 250);
    });
    this.loadMoreBtn.addEventListener('click', () => void this.loadMore());
    this.list.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('li.conversation');
      if (row?.dataset.nick) {
        this.hide();
        this.chat.openConversation(row.dataset.nick);
      }
    });
  }

  protected override onShow(): void {
    if (!this.chat.authenticated) {
      this.list.replaceChildren(h('li', { class: 'empty' }, 'Log in to see your whispers.'));
      this.loadMoreBtn.hidden = true;
      return;
    }
    if (!this.loaded) void this.loadFirst();
    else this.render();
    autoFocus(this.search);
  }

  invalidate(): void {
    this.loaded = false;
    this.order = [];
    this.cursor = null;
    if (this.visible) void this.loadFirst();
  }

  seedUnread(count: number): void {
    this.unreadTotal = Math.max(0, count);
    this.chat.updateUnreadBadge();
  }

  incrementUnread(n: number): void {
    this.unreadTotal += n;
    this.chat.updateUnreadBadge();
  }

  decrementUnread(n: number): void {
    this.unreadTotal = Math.max(0, this.unreadTotal - n);
    this.chat.updateUnreadBadge();
  }

  bumpConversation(username: string): void {
    this.order = [username, ...this.order.filter((u) => u !== username)];
    if (this.visible) this.render();
  }

  override redraw(): void {
    if (this.visible) this.render();
  }

  private upsert(page: ConversationPage): string[] {
    return page.results.map((dto) => {
      const conv = this.chat.ensureConversation(dto.username);
      if (!this.chat.whispers.get(conv.username)?.open) conv.unread = dto.unread;
      conv.id = dto.userId;
      conv.nick = dto.username;
      conv.lastMessage = dto.lastMessage;
      conv.timestamp = dto.timestamp;
      conv.lastMessageFromMe = dto.lastMessageFromMe;
      return conv.username;
    });
  }

  private async loadFirst(): Promise<void> {
    this.loading = true;
    this.list.replaceChildren(h('li', { class: 'empty' }, 'Loading…'));
    const page = await this.chat.api.conversations('', null);
    this.loading = false;
    const keys = this.upsert(page);
    this.order = [...new Set([...this.order.filter((k) => !keys.includes(k)), ...keys])];
    this.sortOrder();
    this.cursor = page.nextPageOffset;
    this.more = page.more;
    this.loaded = true;
    this.render();
    if (!page.results.length && (await this.chat.bridge.auth.savedLogin()) === 'key') {
      // The inbox comes from the website API, which a login key can't use (it only logs in to chat).
      this.list.replaceChildren(
        h(
          'li',
          { class: 'empty' },
          'Your whisper list needs a website login (session cookies). A login key only logs in to chat: whispers you get now still open here, and you can send one with /w nick message.',
        ),
      );
    }
  }

  private async loadMore(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    if (this.searchTerm) {
      if (this.searchMore && this.searchCursor) {
        const term = this.searchTerm;
        const page = await this.chat.api.conversations(term, this.searchCursor);
        if (term === this.searchTerm) {
          this.searchResults.push(...this.upsert(page));
          this.searchCursor = page.nextPageOffset;
          this.searchMore = page.more;
        }
      }
    } else if (this.more && this.cursor) {
      const page = await this.chat.api.conversations('', this.cursor);
      this.order.push(...this.upsert(page).filter((k) => !this.order.includes(k)));
      this.cursor = page.nextPageOffset;
      this.more = page.more;
    }
    this.loading = false;
    this.render();
  }

  private async runSearch(): Promise<void> {
    const term = this.search.value.trim();
    this.searchTerm = term;
    if (!term) {
      this.render();
      return;
    }
    const page = await this.chat.api.conversations(term, null);
    if (term !== this.searchTerm) return;
    this.searchResults = this.upsert(page);
    this.searchCursor = page.nextPageOffset;
    this.searchMore = page.more;
    this.render();
  }

  private sortOrder(): void {
    const ts = (k: string) => {
      const t = this.chat.whispers.get(k)?.timestamp;
      return t ? toTime(t).valueOf() : 0;
    };
    this.order.sort((a, b) => ts(b) - ts(a));
  }

  private render(): void {
    const keys = this.searchTerm ? this.searchResults : this.order;
    const rows = keys
      .map((k) => this.chat.whispers.get(k))
      .filter((c): c is NonNullable<typeof c> => !!c)
      .map((conv) => {
        const preview = `${conv.lastMessageFromMe ? 'You: ' : ''}${conv.lastMessage}`;
        return h(
          'li',
          { class: ['conversation', conv.unread > 0 && 'unread'], dataset: { nick: conv.nick } },
          h('span', { class: 'conversation__indicator' }),
          h(
            'div',
            { class: 'conversation__body' },
            h(
              'div',
              { class: 'conversation__header' },
              h('span', { class: 'conversation__user' }, conv.nick),
              h(
                'span',
                { class: 'conversation__meta' },
                conv.unread > 0 ? h('span', { class: 'conversation__count' }, String(conv.unread)) : null,
                conv.timestamp
                  ? h('time', { class: 'conversation__time' }, dayjs(toTime(conv.timestamp)).fromNow())
                  : null,
              ),
            ),
            h('div', { class: 'conversation__preview' }, preview),
          ),
        );
      });
    if (rows.length === 0)
      rows.push(h('li', { class: 'empty' }, this.searchTerm ? 'No conversations match.' : 'No conversations yet'));
    this.list.replaceChildren(...rows);
    this.loadMoreBtn.hidden = !(this.searchTerm ? this.searchMore : this.more);
  }
}
