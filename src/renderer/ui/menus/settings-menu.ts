import type { Chat } from '../../chat';
import type { SettingValue } from '../../core/settings';
import { h } from '../dom';
import { Menu } from './base';

type Field =
  | { kind: 'check'; key: string; label: string; title?: string; inverted?: boolean }
  | { kind: 'select'; key: string; label: string; options: [string, string][] }
  | { kind: 'list'; key: string; label: string; title: string; placeholder: string };

const SECTIONS: { title: string; fields: Field[] }[] = [
  {
    title: 'Messages',
    fields: [
      {
        kind: 'select',
        key: 'fontscale',
        label: 'Font size',
        options: [
          ['auto', 'Auto'],
          ['none', 'Normal'],
          ['small', 'Small'],
          ['medium', 'Medium'],
          ['large', 'Large'],
        ],
      },
      { kind: 'check', key: 'hideflairicons', label: 'Show flair icons', inverted: true },
      { kind: 'check', key: 'showtime', label: 'Show time', title: 'Show the timestamps next to the messages' },
      {
        kind: 'check',
        key: 'ignorementions',
        label: 'Harsh ignore',
        title: 'Ignore messages that mention ignored users',
      },
      { kind: 'check', key: 'showentireurl', label: 'Show entire URL' },
      {
        kind: 'check',
        key: 'previewallimages',
        label: 'Preview images from any site',
        title: 'Preview image links on any site when hovered. Loading the image shares your IP address with that site.',
      },
      { kind: 'check', key: 'hidensfw', label: 'Hide messages with NSFW links' },
      { kind: 'check', key: 'hidensfl', label: 'Hide messages with NSFL links' },
      { kind: 'check', key: 'censorbadwords', label: 'Censor bad words' },
      {
        kind: 'select',
        key: 'showremoved',
        label: 'Banned messages',
        options: [
          ['0', 'Remove'],
          ['1', 'Show as <censored>'],
          ['2', 'Do nothing'],
        ],
      },
      { kind: 'check', key: 'collapsepolls', label: 'Start polls collapsed' },
      { kind: 'check', key: 'disableanimations', label: 'Disable animations' },
    ],
  },
  {
    title: 'Notifications',
    fields: [
      { kind: 'check', key: 'notificationhighlight', label: 'Notify when highlighted' },
      { kind: 'check', key: 'notificationwhisper', label: 'Notify on whispers' },
      { kind: 'check', key: 'notificationtimeout', label: 'Close notifications after a few seconds' },
    ],
  },
  {
    title: 'Whispers',
    fields: [{ kind: 'check', key: 'showhispersinchat', label: 'Show whispers in chat' }],
  },
  {
    title: 'Highlights, focus & tags',
    fields: [
      { kind: 'check', key: 'highlight', label: 'Highlight when mentioned' },
      { kind: 'check', key: 'focusmentioned', label: 'Include mentions when focused' },
      { kind: 'check', key: 'taggedvisibility', label: 'Increased visibility of tagged users' },
      {
        kind: 'list',
        key: 'customhighlight',
        label: 'Custom highlights',
        title: 'Highlights usernames or text that match (comma separated)',
        placeholder: 'word, another word',
      },
    ],
  },
  {
    title: 'Autocomplete',
    fields: [{ kind: 'check', key: 'autocompletehelper', label: 'Show suggestions' }],
  },
];

export class SettingsMenu extends Menu {
  private inputs = new Map<string, HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>();
  private account: HTMLElement;

  constructor(chat: Chat, button: HTMLElement) {
    super(chat, 'settings', 'Settings', { button, className: 'settings-menu' });
    for (const section of SECTIONS) {
      const box = h('section', { class: 'settings-section' }, h('h4', null, section.title));
      for (const field of section.fields) box.append(this.field(field));
      this.body.append(box);
    }
    this.account = h('div', { class: 'settings-account' });
    this.body.append(h('section', { class: 'settings-section' }, h('h4', null, 'Account & app'), this.account));
  }

  private field(field: Field): HTMLElement {
    if (field.kind === 'check') {
      const input = h('input', { type: 'checkbox', name: field.key });
      input.addEventListener('change', () => {
        const value = field.inverted ? !input.checked : input.checked;
        this.chat.set(field.key, value);
        if (field.key === 'focusmentioned') this.chat.focus.rebuild();
        if ((field.key === 'notificationwhisper' || field.key === 'notificationhighlight') && value) {
          void Notification.requestPermission?.();
        }
      });
      this.inputs.set(field.key, input);
      return h(
        'label',
        { class: 'setting check', title: field.title ?? field.label },
        input,
        h('span', null, field.label),
      );
    }
    if (field.kind === 'select') {
      const select = h(
        'select',
        { name: field.key, class: 'form-control' },
        field.options.map(([v, l]) => h('option', { value: v }, l)),
      );
      select.addEventListener('change', () => {
        // Stored as strings, like the website does.
        const value: SettingValue = select.value;
        this.chat.set(field.key, value);
        if (field.key === 'showremoved') {
          for (const w of this.chat.windows.values()) this.chat.updateMessages(w);
        }
      });
      this.inputs.set(field.key, select);
      return h('label', { class: 'setting select' }, h('span', null, field.label), select);
    }
    const area = h('textarea', {
      name: field.key,
      class: 'form-control',
      rows: '2',
      placeholder: field.placeholder,
      spellcheck: 'false',
    });
    const commit = () => {
      const list = [...new Set(area.value.split(',').map((s) => s.trim()))];
      this.chat.settings.set(field.key, list);
      this.chat.applySettings(false);
      this.chat.commitSettings();
    };
    area.addEventListener('blur', commit);
    area.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      }
    });
    this.inputs.set(field.key, area);
    return h('label', { class: 'setting list', title: field.title }, h('span', null, field.label), area);
  }

  protected override onShow(): void {
    this.refresh();
  }

  refresh(): void {
    for (const section of SECTIONS) {
      for (const field of section.fields) {
        const input = this.inputs.get(field.key);
        const value = this.chat.settings.get(field.key);
        if (!input) continue;
        if (field.kind === 'check')
          (input as HTMLInputElement).checked = field.inverted ? value !== true : value === true;
        else if (field.key === 'showremoved') input.value = String(this.chat.showRemoved());
        else if (field.kind === 'select') input.value = String(value ?? '');
        else input.value = Array.isArray(value) ? value.join(', ') : '';
      }
    }
    const c = this.chat;
    const login = h('button', { class: 'btn btn-primary', type: 'button' }, 'Log in');
    login.addEventListener('click', () => c.bridge.auth.login());
    const cookie = h('button', { class: 'btn', type: 'button' }, 'Log in with browser');
    cookie.title = 'Sign in in your normal browser (needed for Twitch), then paste two cookies';
    cookie.addEventListener('click', () => c.bridge.auth.loginWithBrowser());
    const logout = h('button', { class: 'btn', type: 'button' }, 'Log out');
    logout.addEventListener('click', () => c.bridge.auth.logout());
    const reconnect = h('button', { class: 'btn', type: 'button' }, 'Reconnect');
    reconnect.addEventListener('click', () => c.reconnect());
    this.account.replaceChildren(
      h('p', { class: 'muted' }, c.authenticated ? `Logged in as ${c.user.displayName}.` : 'Not logged in.'),
      h('div', { class: 'btn-row' }, c.authenticated ? logout : login, c.authenticated ? null : cookie, reconnect),
      h('p', { class: 'muted small' }, 'Settings sync with your destiny.gg profile when you are logged in.'),
    );
  }
}
