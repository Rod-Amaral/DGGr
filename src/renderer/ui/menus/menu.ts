import type { Chat } from '../../chat';
import { EmoteMenu } from './emote-menu';
import { EmoteTooltip } from './emote-tooltip';
import { EventActionMenu, MessageActionMenu } from './actions';
import { MessageReportMenu } from './message-report';
import { AboutMenu } from './about-menu';
import { SettingsMenu } from './settings-menu';
import { SkinMenu } from './skin-menu';
import { UserInfoMenu } from './user-info';
import { UserListMenu } from './user-list';
import { WhisperMenu } from './whisper-menu';
import { closeMenus, type Menu } from './base';

export { Menu, closeMenus } from './base';

interface MenuMap {
  about: AboutMenu;
  settings: SettingsMenu;
  skins: SkinMenu;
  emotes: EmoteMenu;
  'emote-tooltip': EmoteTooltip;
  users: UserListMenu;
  whispers: WhisperMenu;
  'user-info': UserInfoMenu;
  'message-actions': MessageActionMenu;
  'message-report': MessageReportMenu;
  'event-actions': EventActionMenu;
}

export class MenuManager {
  private menus = new Map<keyof MenuMap, Menu>();

  constructor(chat: Chat) {
    const b = chat.layout.buttons;
    this.menus.set('about', new AboutMenu(chat));
    this.menus.set('settings', new SettingsMenu(chat, b.settings));
    this.menus.set('skins', new SkinMenu(chat));
    this.menus.set('emotes', new EmoteMenu(chat, b.emotes));
    this.menus.set('emote-tooltip', new EmoteTooltip(chat));
    this.menus.set('users', new UserListMenu(chat, b.users));
    this.menus.set('whispers', new WhisperMenu(chat, b.whispers));
    this.menus.set('user-info', new UserInfoMenu(chat));
    this.menus.set('message-actions', new MessageActionMenu(chat));
    this.menus.set('message-report', new MessageReportMenu(chat));
    this.menus.set('event-actions', new EventActionMenu(chat));

    b.settings.addEventListener('click', () => this.toggle('settings'));
    b.emotes.addEventListener('click', () => this.toggle('emotes'));
    b.users.addEventListener('click', () => this.toggle('users'));
    b.whispers.addEventListener('click', () => this.toggle('whispers'));
    b.upload.addEventListener('click', () => {
      closeMenus(chat);
      chat.bridge.upload.open();
    });
    b.watching.addEventListener('click', () => chat.toggleWatchingFocus());
    b.login.addEventListener('click', () => chat.bridge.auth.login());

    // Clicking anywhere outside an open menu closes it.
    document.addEventListener('mousedown', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('.chat-menu') || target.closest('.tool-btn')) return;
      closeMenus(chat);
    });
  }

  get<K extends keyof MenuMap>(name: K): MenuMap[K] | undefined {
    return this.menus.get(name) as MenuMap[K] | undefined;
  }

  all(): Menu[] {
    return [...this.menus.values()];
  }

  toggle(name: keyof MenuMap): void {
    this.menus.get(name)?.toggle();
  }

  anyVisible(): boolean {
    return this.all().some((m) => m.visible);
  }
}
