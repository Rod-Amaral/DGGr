import type { Chat } from '../../chat';
import { ExternalMessage, UserMessage } from '../messages';
import { h, icon } from '../dom';
import { Menu } from './base';

/** DGGr adds reporting and device-local Kick mutes to the official client's moderator actions. */
export class MessageActionMenu extends Menu {
  private target: UserMessage | ExternalMessage | null = null;

  constructor(chat: Chat) {
    super(chat, 'message-actions', '', { floating: true, className: 'action-menu' });
    this.body.setAttribute('role', 'menu');
    this.body.setAttribute('aria-label', 'Message actions');
    this.body.addEventListener('keydown', (event) => {
      if (event.key === 'Tab') {
        this.hide();
        return;
      }
      const items = Array.from(this.body.querySelectorAll('button'));
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      items[(next + items.length) % items.length]?.focus();
    });
    chat.mainWindow.on('remove', (removed) => {
      if (this.target && removed.includes(this.target)) this.hide();
    });
    chat.mainWindow.on('hide', () => this.hide());
  }

  openFor(row: HTMLElement, x: number, y: number): boolean {
    this.hide();
    const message = this.chat.mainWindow.messages.find((item) => item.el === row);
    if (message instanceof UserMessage && message.isPublicUserLine) {
      if (message.publicChatLine) {
        this.addAction('Report to destiny.gg…', () => this.chat.menus.get('message-report')?.openFor(message));
      }
      if (this.chat.hasModPowers()) {
        this.addAction(message.spotlightKey ? 'Remove spotlight' : 'Spotlight message', () => {
          if (!this.chat.hasModPowers() || !message.user) return;
          if (message.spotlightKey) this.chat.source.send('UNSPOTLIGHT', { data: message.spotlightKey });
          else
            this.chat.source.send('SPOTLIGHT', {
              nick: message.user.displayName,
              messageTimestamp: message.timestamp.valueOf(),
              data: message.message,
            });
        });
      }
    } else if (message instanceof ExternalMessage && message.external.source === 'kick') {
      const url = message.kickChannelUrl;
      if (url)
        this.addAction(
          'Report on Kick',
          () => this.chat.bridge.openExternal(url),
          'Open this channel in your browser. Select the message or the chatter in Kick chat, then choose Report.',
        );
      const { id, name } = message.external.user;
      const external = this.chat.bridge.externalChats;
      if (id !== undefined && external) {
        this.addAction(
          'Mute in DGGr',
          () => {
            void external.setKickMute(id, name).then((ok) => {
              if (!ok) this.chat.error('Could not save this Kick mute.');
            });
          },
          'Hide this sender’s Kick messages on this device',
        );
      }
    } else return false;

    const first = this.body.querySelector('button');
    if (!first) return false;
    this.chat.menus.get('user-info')?.hide();
    this.chat.menus.get('emote-tooltip')?.hide();
    this.target = message;
    this.show();
    this.positionAt(x, y);
    first.focus({ preventScroll: true });
    return true;
  }

  private addAction(label: string, run: () => void, title?: string): void {
    const button = h('button', { type: 'button', role: 'menuitem', class: 'menu-item', title }, label);
    button.addEventListener('click', () => {
      if (!this.body.contains(button)) return;
      const target = this.target;
      this.hide();
      if (target && this.chat.mainWindow.messages.includes(target)) run();
    });
    this.body.append(button);
  }

  protected override onHide(): void {
    if (this.target?.el.isConnected && this.chat.mainWindow.visible) this.target.el.focus({ preventScroll: true });
    this.target = null;
    this.body.replaceChildren();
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
