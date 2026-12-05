import { h, icon } from './dom';

/** The static app skeleton: tabs, event bar, poll, output, input and toolbar. */
export class LayoutView {
  readonly tabs: HTMLElement;
  readonly eventBar: HTMLElement;
  readonly eventSelected: HTMLElement;
  readonly pollFrame: HTMLElement;
  readonly outputFrame: HTMLElement;
  readonly output: HTMLElement;
  readonly pinned: HTMLElement;
  readonly inputFrame: HTMLElement;
  readonly autocomplete: HTMLElement;
  readonly input: HTMLTextAreaElement;
  readonly charCount: HTMLElement;
  readonly subonly: HTMLElement;
  readonly menus: HTMLElement;
  readonly loginScreen: HTMLElement;
  readonly connection: HTMLElement;
  readonly buttons: {
    emotes: HTMLButtonElement;
    whispers: HTMLButtonElement;
    upload: HTMLButtonElement;
    watching: HTMLButtonElement;
    settings: HTMLButtonElement;
    users: HTMLButtonElement;
    login: HTMLButtonElement;
  };
  private whisperBadge: HTMLElement;

  constructor(readonly root: HTMLElement) {
    root.classList.add('chat');

    this.tabs = h('div', { id: 'chat-windows-select', class: 'tabs', hidden: true });
    this.eventBar = h('div', { id: 'chat-event-bar', class: 'event-bar' });
    this.pollFrame = h('div', { id: 'chat-poll-frame' });
    this.eventSelected = h('div', { id: 'chat-event-selected', hidden: true });
    this.pinned = h('div', { id: 'chat-pinned-message' });
    this.output = h('div', { class: 'chat-windows' });
    this.connection = h('div', { class: 'connection-state', hidden: true }, 'Connecting…');
    this.outputFrame = h(
      'div',
      { id: 'chat-output-frame' },
      this.eventSelected,
      this.pinned,
      this.output,
      this.connection,
    );

    this.autocomplete = h('div', { id: 'chat-auto-complete', class: 'chat-auto-complete' }, h('ul'));
    this.input = h('textarea', {
      id: 'chat-input-control',
      placeholder: 'Getting things ready ...',
      autocomplete: 'off',
      spellcheck: 'true',
      rows: '1',
      enterkeyhint: 'send',
      'aria-label': 'Chat message',
    });
    this.subonly = h('span', { class: 'subonly-badge', hidden: true, title: 'Subscriber only mode' }, 'SUB');
    this.charCount = h('span', { class: 'char-count', hidden: true });

    const btn = (name: string, title: string, iconName: string) =>
      h(
        'button',
        { class: 'tool-btn', type: 'button', title, 'aria-label': title, dataset: { tool: name } },
        icon(iconName),
      );
    this.whisperBadge = h('span', { class: 'badge', hidden: true });
    const whispers = btn('whispers', 'Whispers', 'message');
    whispers.append(this.whisperBadge);
    this.buttons = {
      emotes: btn('emotes', 'Emotes', 'smile'),
      whispers,
      upload: btn('upload', 'Upload an image, video or file and paste its link', 'upload'),
      watching: btn('watching', 'Watching focus: only show people watching the same stream as you', 'eye'),
      settings: btn('settings', 'Settings', 'settings'),
      users: btn('users', 'Users', 'users'),
      login: h('button', { class: 'login-btn', type: 'button' }, 'Log in'),
    };

    this.inputFrame = h(
      'div',
      { id: 'chat-input-frame' },
      this.autocomplete,
      h('div', { id: 'chat-input-wrap' }, this.input, this.subonly, this.charCount),
      h(
        'div',
        { id: 'chat-tools-wrap' },
        h('div', { class: 'tools-left' }, this.buttons.emotes, this.buttons.whispers, this.buttons.upload),
        h(
          'div',
          { class: 'tools-right' },
          this.buttons.login,
          this.buttons.watching,
          this.buttons.settings,
          this.buttons.users,
        ),
      ),
    );

    this.menus = h('div', { id: 'chat-menus' });
    this.loginScreen = h(
      'div',
      { id: 'chat-login-screen', hidden: true },
      h(
        'div',
        { class: 'login-card' },
        h('h3', null, 'Log in to chat'),
        h('p', null, 'You need to be signed in with your destiny.gg account to send messages.'),
        h(
          'div',
          { class: 'login-actions' },
          h('button', { class: 'btn btn-primary', type: 'button', dataset: { action: 'login' } }, 'Log in'),
          h('button', { class: 'btn', type: 'button', dataset: { action: 'cookie' } }, 'Log in with session cookies'),
        ),
        h(
          'p',
          { class: 'login-hint' },
          'Signing in with Twitch, Google, Kick or X? They block sign-in inside apps: sign in to destiny.gg in your browser, then use “Log in with session cookies” (or a login key).',
        ),
        h('button', { class: 'link-btn', type: 'button', dataset: { action: 'key' } }, 'Use a login key'),
        h('button', { class: 'link-btn', type: 'button', dataset: { action: 'cancel' } }, 'No thanks'),
      ),
    );

    root.append(
      this.tabs,
      this.eventBar,
      this.pollFrame,
      this.outputFrame,
      this.inputFrame,
      this.menus,
      this.loginScreen,
    );
  }

  setWhisperBadge(count: number): void {
    this.whisperBadge.hidden = count <= 0;
    this.whisperBadge.textContent = count > 99 ? '99+' : String(count);
    this.buttons.whispers.classList.toggle('has-unread', count > 0);
  }

  setConnected(connected: boolean): void {
    this.root.classList.toggle('disconnected', !connected);
  }

  setSubOnly(show: boolean, title: string): void {
    this.subonly.hidden = !show;
    this.subonly.title = title;
  }

  setWatchingFocus(on: boolean): void {
    this.buttons.watching.classList.toggle('active', on);
  }

  showLogin(): void {
    this.loginScreen.hidden = false;
  }

  hideLogin(): void {
    this.loginScreen.hidden = true;
  }
}
