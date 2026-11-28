import type { Chat } from '../../chat';
import { h, icon } from '../dom';
import { Menu } from './base';

/** Moderator actions on a chat line (spotlight). */
export class MessageActionMenu extends Menu {
  private target: HTMLElement | null = null;
  private spotlight: HTMLButtonElement;

  constructor(chat: Chat) {
    super(chat, 'message-actions', '', { floating: true, className: 'action-menu' });
    this.spotlight = h(
      'button',
      { class: 'menu-item', type: 'button' },
      icon('spotlight'),
      h('span', null, 'Spotlight message'),
    );
    this.spotlight.addEventListener('click', () => this.toggleSpotlight());
    this.body.append(this.spotlight);
  }

  openFor(messageEl: HTMLElement, anchor: Element): void {
    if (!this.chat.hasModPowers()) return;
    this.target?.classList.remove('msg-menu-open');
    this.target = messageEl;
    messageEl.classList.add('msg-menu-open');
    this.spotlight.querySelector('span')!.textContent = messageEl.dataset.spotlightKey
      ? 'Remove spotlight'
      : 'Spotlight message';
    this.show();
    this.positionUnder(anchor);
  }

  protected override onHide(): void {
    this.target?.classList.remove('msg-menu-open');
  }

  private toggleSpotlight(): void {
    const el = this.target;
    this.hide();
    if (!el) return;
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
