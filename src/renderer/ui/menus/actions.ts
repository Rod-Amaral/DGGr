import type { Chat } from '../../chat';
import { UserMessage } from '../messages';
import { h, icon } from '../dom';
import { Menu } from './base';

/** DGGr also exposes a local report draft to guests on confirmed public messages. */
export class MessageActionMenu extends Menu {
  private target: HTMLElement | null = null;
  private spotlight: HTMLButtonElement;
  private report = h('button', { class: 'menu-item', type: 'button' }, 'Report to destiny.gg…');

  private selectedPublicMessage(): UserMessage | null {
    const message = this.chat.mainWindow.messages.find((item) => item.el === this.target);
    return message instanceof UserMessage && message.publicChatLine && !message.target ? message : null;
  }

  constructor(chat: Chat) {
    super(chat, 'message-actions', '', { floating: true, className: 'action-menu' });
    this.spotlight = h(
      'button',
      { class: 'menu-item', type: 'button' },
      icon('spotlight'),
      h('span', null, 'Spotlight message'),
    );
    this.spotlight.addEventListener('click', () => this.toggleSpotlight());
    this.report.addEventListener('click', () => {
      const message = this.selectedPublicMessage();
      this.hide();
      if (message) this.chat.menus.get('message-report')?.openFor(message);
    });
    this.body.append(this.report, this.spotlight);
  }

  openFor(messageEl: HTMLElement, anchor: Element): void {
    this.target?.classList.remove('msg-menu-open');
    this.target = messageEl;
    this.spotlight.hidden = !this.chat.hasModPowers();
    this.report.hidden = !this.selectedPublicMessage();
    if (this.spotlight.hidden && this.report.hidden) {
      this.hide();
      return;
    }
    messageEl.classList.add('msg-menu-open');
    this.spotlight.querySelector('span')!.textContent = messageEl.dataset.spotlightKey
      ? 'Remove spotlight'
      : 'Spotlight message';
    this.show();
    this.positionUnder(anchor);
    (this.report.hidden ? this.spotlight : this.report).focus();
  }

  protected override onHide(): void {
    this.target?.classList.remove('msg-menu-open');
    this.target?.querySelector<HTMLElement>('.message-actions-trigger')?.focus({ preventScroll: true });
  }

  private toggleSpotlight(): void {
    const el = this.target;
    this.hide();
    if (!el || !this.chat.hasModPowers()) return;
    const key = el.dataset.spotlightKey;
    if (key) {
      this.chat.source.send('UNSPOTLIGHT', { data: key });
      return;
    }
    const message = this.chat.mainWindow.messages.find((m) => m.el === el);
    if (!message?.user) return;
    this.chat.source.send('SPOTLIGHT', {
      nick: message.user.displayName,
      messageTimestamp: message.timestamp.valueOf(),
      data: message.message,
    });
  }
}

/** Moderator actions on a paid event (remove it). */
export class EventActionMenu extends Menu {
  private uuid = '';

  constructor(chat: Chat) {
    super(chat, 'event-actions', '', { floating: true, className: 'action-menu' });
    const remove = h(
      'button',
      { class: 'menu-item danger', type: 'button' },
      icon('trash'),
      h('span', null, 'Remove event'),
    );
    remove.addEventListener('click', () => {
      this.hide();
      if (this.uuid) this.chat.source.send('REMOVEEVENT', { data: this.uuid });
      this.chat.eventBar.unselect();
    });
    this.body.append(remove);
  }

  openFor(uuid: string, anchor: Element): void {
    if (!this.chat.hasModPowers() || !uuid) return;
    this.uuid = uuid;
    this.show();
    this.positionUnder(anchor);
  }
}
