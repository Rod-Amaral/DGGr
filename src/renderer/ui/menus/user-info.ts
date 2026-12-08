// Adapted in part (last public message) from destinygg/chat-gui by destiny.gg,
// CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). See LICENSE.md.

import type { Chat } from '../../chat';
import { ChatUser } from '../../core/user';
import { dayjs, formatFull, toTime } from '../../core/time';
import { h, icon } from '../dom';
import { ComboMessage, flairIcons, UserMessage } from '../messages';
import { Menu } from './base';

const GENDER_LABELS: Record<string, string> = { male: 'Male', female: 'Female', nonbinary: 'Nonbinary' };
const AGE_LABELS: Record<string, string> = {
  'under-18': 'Under 18',
  '18-24': '18-24',
  '25-34': '25-34',
  '35-44': '35-44',
  '45-54': '45-54',
  '55+': '55+',
};
const MUTE_DURATIONS = ['1m', '10m', '1h', '1d'];
const BAN_DURATIONS = ['1d', '7d', '30d', 'Perm'];
const HISTORY_COUNT = 50;

/** Right-click a username: profile details, recent messages and actions. */
export class UserInfoMenu extends Menu {
  private nick = '';
  private reportMessage: UserMessage | null = null;
  private readonly reportButton = h(
    'button',
    { class: 'action-btn', type: 'button', hidden: true },
    'Report to destiny.gg…',
  );
  private header = h('div', { class: 'user-info-header' });
  private details = h('div', { class: 'user-info-details' });
  private actions = h('div', { class: 'user-info-actions' });
  private durations = h('div', { class: 'user-info-durations', hidden: true });
  private history = h('div', { class: 'user-info-history' });
  private historyStatus = h('p', { class: 'muted small' });
  private readonly profileControls = h(
    'div',
    null,
    this.actions,
    this.durations,
    h('h6', { class: 'user-info-history-title' }, 'Recent messages'),
    this.historyStatus,
    this.history,
  );
  private readonly lastMessageTime = h('time');
  private readonly lastMessage = h(
    'h5',
    { class: 'subheader' },
    h('span', { class: 'label' }, 'Last message: '),
    this.lastMessageTime,
  );
  private request = 0;

  constructor(chat: Chat) {
    super(chat, 'user-info', '', { floating: true, closesOnOutside: false, className: 'user-info-menu' });
    const close = h('button', { class: 'menu-close', type: 'button', title: 'Close' }, icon('close'));
    close.addEventListener('click', () => this.hide());
    const clearReport = () => {
      if (document.activeElement === this.reportButton) close.focus({ preventScroll: true });
      this.setReportMessage(null);
    };
    chat.mainWindow.on('remove', (removed) => {
      if (this.reportMessage && removed.includes(this.reportMessage)) clearReport();
    });
    chat.mainWindow.on('hide', clearReport);
    this.reportButton.addEventListener('click', () => {
      const message = this.reportMessage;
      if (!message) return;
      this.hide();
      this.chat.menus.get('message-report')?.openFor(message);
    });
    this.body.append(
      h('div', { class: 'user-info-top' }, this.header, close),
      this.details,
      this.reportButton,
      this.profileControls,
    );
  }

  /** `messageEl` is the chat line that was clicked (its text is shown first). */
  open(nick: string, messageEl: HTMLElement | null, x: number, y: number): void {
    if (!nick) return;
    this.nick = nick.toLowerCase();
    const req = ++this.request;
    const cached = this.chat.users.get(this.nick) ?? new ChatUser(nick);
    let latest = -Infinity;
    let reportMessage: UserMessage | null = null;
    for (const line of this.chat.mainWindow.messages) {
      if (
        line.el === messageEl &&
        line instanceof UserMessage &&
        line.isPublicUserLine &&
        line.publicChatLine &&
        line.user?.username === this.nick
      ) {
        reportMessage = line;
      }
      for (const message of line instanceof ComboMessage ? line.messages : [line]) {
        if (message.type === 'USER' && !message.target && message.user?.username === this.nick) {
          latest = Math.max(latest, message.timestamp.valueOf());
        }
      }
    }
    this.setReportMessage(reportMessage);
    this.showLastMessage(latest);
    this.profileControls.hidden = false;
    this.renderUser(cached);
    this.renderActions(cached);
    this.durations.hidden = true;
    this.history.replaceChildren();
    const clicked =
      messageEl?.classList.contains('msg-user') && messageEl.dataset.username === this.nick
        ? messageEl.cloneNode(true)
        : null;
    if (clicked instanceof HTMLElement) {
      clicked.removeAttribute('tabindex');
      this.history.append(clicked);
    }
    this.historyStatus.textContent = 'Loading history…';
    this.show();
    this.positionAt(x + 8, y - 20);

    void this.chat.api
      .userInfo(cached.displayName)
      .then((data) => {
        if (req !== this.request) return;
        if (!data) {
          this.request++; // A late history response cannot populate a missing profile.
          this.header.replaceChildren(h('span', { class: 'username' }, cached.displayName));
          this.details.replaceChildren(h('p', { class: 'muted' }, 'User not found.'));
          this.profileControls.hidden = true;
          return;
        }
        const user = new ChatUser(data as never);
        this.renderUser(user);
        this.renderActions(user);
      })
      .catch(() => {});

    void this.chat.api
      .rustleLogs(cached.displayName)
      .then((messages) => {
        if (req !== this.request) return;
        const list = messages.slice(0, HISTORY_COUNT);
        for (const m of list) {
          if (Number.isFinite(m.timestamp)) latest = Math.max(latest, m.timestamp);
        }
        this.showLastMessage(latest);
        this.historyStatus.textContent = list.length ? '' : 'No recent messages.';
        const user = this.chat.users.get(this.nick) ?? cached;
        const nodes = list.reverse().map((m) => {
          const msg = new UserMessage(m.text, user, m.timestamp);
          msg.historical = true;
          msg.el = msg.render(this.chat);
          return msg.el;
        });
        this.history.prepend(...nodes);
        this.history.scrollTop = this.history.scrollHeight;
      })
      .catch(() => {
        if (req === this.request) this.historyStatus.textContent = 'Could not load message history.';
      });
  }

  protected override onHide(): void {
    this.setReportMessage(null);
    this.request++;
  }

  private setReportMessage(message: UserMessage | null): void {
    this.reportMessage = message;
    this.reportButton.hidden = !message;
  }

  private showLastMessage(timestamp: number): void {
    this.lastMessage.hidden = !Number.isFinite(timestamp);
    if (this.lastMessage.hidden) return;
    this.lastMessageTime.dateTime = new Date(timestamp).toISOString();
    this.lastMessageTime.textContent = dayjs(Math.min(timestamp, Date.now())).fromNow();
  }

  private renderUser(user: ChatUser): void {
    const color = this.chat.flairs.colorFlair(user);
    const photo = user.photo ? this.chat.config.profilePhotos[user.photo] : null;
    const link = h(
      'a',
      {
        class: 'user-identity-link',
        href: `${this.chat.config.dggOrigin}/u/${encodeURIComponent(user.displayName)}`,
        target: '_blank',
        rel: 'noopener',
      },
      photo ? h('img', { class: 'profile-photo', src: photo, alt: '' }) : null,
      h('span', { class: ['username', 'user', color?.name] }, user.displayName),
    );
    this.header.replaceChildren(link);

    const rows: HTMLElement[] = [];
    const row = (label: string, value: string | null | undefined) => {
      if (value) rows.push(h('h5', { class: 'subheader' }, h('span', { class: 'label' }, label), value));
    };
    if (user.watching?.platform) row('Watching: ', `${user.watching.platform}/${user.watching.id}`);
    if (user.createdDate) row('Joined: ', formatFull(toTime(user.createdDate)).replace(/, .*$/, ''));
    rows.push(this.lastMessage);
    if (user.subscription?.tier)
      row(
        'Subscription: ',
        `Tier ${user.subscription.tier}${user.subscription.source ? ` (${user.subscription.source})` : ''}`,
      );
    row('Age: ', user.age ? (AGE_LABELS[user.age] ?? user.age) : null);
    row('Gender: ', user.gender ? (GENDER_LABELS[user.gender] ?? user.gender) : null);
    row('Bio: ', user.bio);
    row('Tag: ', this.chat.taggedNotes.get(this.nick) || null);
    const flairs = flairIcons(user, this.chat);
    const labels = this.chat.flairs.forUser(user).filter((f) => !f.hidden);
    if (flairs || labels.length) {
      rows.push(
        h(
          'div',
          { class: 'flairs' },
          labels.map((f) =>
            h(
              'span',
              { class: 'flair-chip', title: f.description || f.label },
              h('i', { class: ['flair', f.name] }),
              f.label,
            ),
          ),
        ),
      );
    }
    this.details.replaceChildren(...rows);
  }

  private renderActions(user: ChatUser): void {
    const c = this.chat;
    const self = user.username === c.user.username;
    const btn = (label: string, iconName: string, fn: () => void, cls = '') => {
      const b = h(
        'button',
        { class: ['action-btn', cls], type: 'button', title: label },
        icon(iconName),
        h('span', null, label),
      );
      b.addEventListener('click', fn);
      return b;
    };
    const buttons: HTMLElement[] = [];
    if (c.authenticated && !self) {
      buttons.push(
        btn('Whisper', 'message', () => {
          this.hide();
          c.openConversation(user.displayName);
        }),
      );
    }
    const focused = c.focus.isFocusedOn(this.nick);
    buttons.push(
      btn(
        focused ? 'Remove highlight' : 'Highlight',
        'highlight',
        () => {
          c.focus.toggleFocus(this.nick);
          this.renderActions(user);
        },
        focused ? 'active' : '',
      ),
    );
    buttons.push(
      btn('Logs', 'logs', () => {
        this.hide();
        void c.cmdSTALK([this.nick]);
      }),
    );
    if (!user.isBot() && !self) {
      if (c.ignoring.has(this.nick)) {
        buttons.push(
          btn('Unignore', 'ignore', () => {
            c.ignore(this.nick, false);
            c.status(`${this.nick} has been removed from your ignore list`);
            this.hide();
          }),
        );
      } else {
        buttons.push(
          btn('Ignore', 'ignore', () => {
            c.ignore(this.nick, true);
            c.removeMessagesByNick(this.nick);
            c.status(`Ignoring ${this.nick}`);
            this.hide();
          }),
        );
      }
    }
    buttons.push(
      btn('Rustlesearch', 'search', () =>
        c.bridge.openExternal(`https://rustlesearch.dev/?username=${encodeURIComponent(this.nick)}`),
      ),
    );
    if (c.hasModPowers() && !self) {
      buttons.push(btn('Mute', 'mute', () => this.showDurations('mute'), 'mod'));
      buttons.push(btn('Ban', 'ban', () => this.showDurations('ban'), 'mod'));
      if (user.id)
        buttons.push(
          btn('Admin', 'user', () => c.bridge.openExternal(`${c.config.dggOrigin}/admin/user/${user.id}/edit`), 'mod'),
        );
    }
    this.actions.replaceChildren(...buttons);
  }

  private showDurations(kind: 'mute' | 'ban'): void {
    const list = kind === 'mute' ? MUTE_DURATIONS : BAN_DURATIONS;
    this.durations.replaceChildren(
      h('span', { class: 'muted small' }, kind === 'mute' ? 'Mute for' : 'Ban for'),
      ...list.map((d) => {
        const b = h('button', { class: 'btn small', type: 'button' }, d);
        b.addEventListener('click', () => {
          if (kind === 'mute') this.chat.cmdMUTE([this.nick, d]);
          else this.chat.cmdBAN([this.nick, d, `${this.nick} banned by ${this.chat.user.displayName}.`], 'IPBAN');
          this.hide();
        });
        return b;
      }),
    );
    this.durations.hidden = false;
  }
}
