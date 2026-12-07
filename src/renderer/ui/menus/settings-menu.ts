import type { Chat } from '../../chat';
import type { AppPrefKey, AppPrefs } from '../../../shared/ipc';
import type { SettingValue } from '../../core/settings';
import { LITTERBOX_EXPIRIES, UPLOAD_HOSTS } from '../../../shared/uploads';
import { h } from '../dom';
import { ReleaseActions } from '../update-check';
import { Menu } from './base';
import { softwareNotices } from '../software-notices';
import { OtherChatsSection } from './other-chats-section';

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
        title: 'Preview image links from any HTTPS site. Loading the image shares your IP address with that site.',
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
  private prefInputs = new Map<AppPrefKey, HTMLInputElement>();
  private prefNote!: HTMLElement;
  private uploadSelect!: HTMLSelectElement;
  private expirySelect!: HTMLSelectElement;
  private expiryRow!: HTMLElement;
  private skinSelect!: HTMLSelectElement;
  private otherChats: OtherChatsSection | null = null;

  private readonly updateBanner: HTMLElement;
  private readonly updateTitle = h('p', { class: 'update-banner-title', 'aria-live': 'polite' });
  private readonly updateSummary = h('ul', { class: 'update-summary' });
  private readonly updateActions: ReleaseActions;

  constructor(chat: Chat, button: HTMLElement) {
    super(chat, 'settings', 'Settings', { button, className: 'settings-menu' });
    // A newer DGGr release, at the top while the app is older (ui/update-check.ts).
    this.updateActions = new ReleaseActions(chat.updates);
    this.updateBanner = h(
      'section',
      { class: 'update-banner', hidden: true, 'aria-label': 'Available update' },
      this.updateTitle,
      this.updateSummary,
      this.updateActions.el,
    );
    this.body.append(this.updateBanner);
    if (chat.isExtraWindow) {
      this.body.append(
        h(
          'p',
          { class: 'extra-window-note' },
          'This is an extra window. Chat settings and the skin you pick here apply to this window only, until you close it. The main window keeps the saved ones.',
        ),
      );
    }
    chat.updates.onChange(() => this.renderUpdate());
    for (const section of SECTIONS) {
      const box = h('section', { class: 'settings-section' }, h('h4', null, section.title));
      for (const field of section.fields) {
        box.append(this.field(field));
        if (field.key === 'disableanimations') box.append(this.emotesAsTextField());
      }
      this.body.append(box);
    }
    this.body.append(this.buildSkinSection());
    this.body.append(this.buildAppSection());
    // Kick and YouTube chat for power users: desktop only for now.
    if (!this.android()) {
      this.otherChats = new OtherChatsSection(chat.bridge);
      this.body.append(this.otherChats.el);
    }
    this.account = h('div', { class: 'settings-account' });
    const about = h('button', { type: 'button', class: 'btn', dataset: { action: 'open-about' } }, 'About DGGr');
    about.addEventListener('click', () => chat.menus.get('about')?.open());
    this.body.append(h('section', { class: 'settings-section' }, h('h4', null, 'Account & app'), this.account, about));
    this.body.append(softwareNotices(this.android()));
    chat.bridge.prefs.onChanged((prefs) => this.applyPrefs(prefs));
  }

  private renderUpdate(): void {
    const release = this.chat.updates.latest;
    this.updateBanner.hidden = !release;
    this.updateActions.render(release);
    if (!release) return;
    const title = `DGGr ${release.version} is available (you have ${this.chat.updates.currentVersion})`;
    if (this.updateTitle.textContent !== title) this.updateTitle.textContent = title;
    this.updateSummary.hidden = !release.summary.length;
    this.updateSummary.replaceChildren(...release.summary.map((item) => h('li', null, item)));
  }

  /** An app preference (not synced to destiny.gg), shown with the chat settings it belongs to. */
  private emotesAsTextField(): HTMLElement {
    const input = h('input', { type: 'checkbox', name: 'app-emotesAsText' });
    input.addEventListener('change', () => this.chat.bridge.prefs.set('emotesAsText', input.checked));
    this.prefInputs.set('emotesAsText', input);
    return h(
      'label',
      {
        class: 'setting check',
        title: 'Show each emote as its name instead of the picture. A skin can turn this on or off when you pick it.',
      },
      input,
      h('span', null, 'Show emotes as text'),
    );
  }

  /** Which skin the app uses, and the way into the skin editor. */
  private buildSkinSection(): HTMLElement {
    this.skinSelect = h('select', { name: 'app-skin', class: 'form-control', 'aria-label': 'Skin' });
    this.skinSelect.addEventListener('change', () => this.chat.skins.activate(this.skinSelect.value));
    const edit = h('button', { class: 'btn', type: 'button' }, 'Customize skins…');
    edit.title = 'Change colours, background, names, icons and more, or import a skin';
    edit.addEventListener('click', () => this.chat.menus.get('skins')?.show());
    this.chat.skins.onChange(() => this.fillSkins());
    return h(
      'section',
      { class: 'settings-section' },
      h('h4', null, 'Skin'),
      h('div', { class: 'setting skin-pick' }, this.skinSelect, edit),
    );
  }

  private fillSkins(): void {
    const skins = this.chat.skins;
    this.skinSelect.replaceChildren(...skins.all.map((s) => h('option', { value: s.id }, s.name)));
    this.skinSelect.value = skins.active.id;
  }

  /** App-only options, kept by the main process (not synced to destiny.gg). */
  private buildAppSection(): HTMLElement {
    const box = h('section', { class: 'settings-section' }, h('h4', null, 'App: notifications, background & uploads'));
    const fields: [AppPrefKey, string, string][] = [
      [
        'notifyMentions',
        'Notify when mentioned',
        'Desktop notification when someone mentions you (or a highlight matches) while the app is in the background',
      ],
      [
        'notifyMentionsTaggedOnly',
        '…only from people I’ve tagged',
        'Mention notifications only from users you tagged with /tag',
      ],
      ['notifyWhispers', 'Notify on whispers', 'Desktop notification for whispers while the app is in the background'],
      [
        'notifyWhispersTaggedOnly',
        '…only from people I’ve tagged',
        'Whisper notifications only from users you tagged with /tag',
      ],
      [
        'closeToTray',
        'Keep running in the tray when closed',
        'Closing the window keeps the chat connected in the system tray',
      ],
      ['startAtLogin', 'Start when I log in to my computer', 'Starts quietly in the tray'],
    ];
    // On Android, closeToTray means staying connected in the background, and there is no start at login.
    const android = document.documentElement.classList.contains('platform-android');
    if (android) {
      fields.splice(
        fields.findIndex(([k]) => k === 'closeToTray'),
        1,
        [
          'closeToTray',
          'Stay connected in the background',
          'Keeps chat connected after you leave the app (shows a notification, uses some battery). Off: DGGr disconnects when you leave and reconnects when you come back.',
        ],
      );
      fields.splice(
        fields.findIndex(([k]) => k === 'startAtLogin'),
        1,
      );
    }
    for (const [key, label, title] of fields) {
      const input = h('input', { type: 'checkbox', name: `app-${key}` });
      input.addEventListener('change', () => this.chat.bridge.prefs.set(key, input.checked));
      this.prefInputs.set(key, input);
      const sub = key.endsWith('TaggedOnly');
      box.append(
        h('label', { class: sub ? 'setting check sub' : 'setting check', title }, input, h('span', null, label)),
      );
    }
    this.prefNote = h(
      'p',
      { class: 'muted small', hidden: true },
      'Start at login is only available in the installed app.',
    );
    box.append(this.prefNote);

    this.uploadSelect = h(
      'select',
      { name: 'app-uploadHost', class: 'form-control' },
      UPLOAD_HOSTS.map((host) => h('option', { value: host.id }, host.label)),
    );
    this.uploadSelect.addEventListener('change', () => {
      const host = UPLOAD_HOSTS.find((x) => x.id === this.uploadSelect.value);
      if (host) this.chat.bridge.prefs.setUploadHost(host.id);
    });
    box.append(
      h(
        'label',
        {
          class: 'setting select',
          title: 'Choose where to upload files. With Imgur, copy the link from your browser into your message.',
        },
        h('span', null, 'Upload site'),
        this.uploadSelect,
      ),
    );
    const paste = h('input', { type: 'checkbox', name: 'app-pasteUpload' });
    paste.addEventListener('change', () => this.chat.bridge.prefs.set('pasteUpload', paste.checked));
    this.prefInputs.set('pasteUpload', paste);
    box.append(
      h(
        'label',
        {
          class: 'setting check',
          title: android
            ? 'Pasting an image or video into the message box uploads it to the upload site (femboy.beauty or Litterbox) and puts the link in your message. You still tap Send.'
            : 'Pasting an image or video into the message box, or dropping one on the chat, uploads it to femboy.beauty or Litterbox and puts the link in your message. You still press Enter to send it.',
        },
        paste,
        h('span', null, android ? 'Upload pasted images and videos' : 'Upload pasted and dropped images and videos'),
      ),
    );

    this.expirySelect = h(
      'select',
      { name: 'app-litterboxExpiry', class: 'form-control' },
      LITTERBOX_EXPIRIES.map((e) => h('option', { value: e.id }, e.label)),
    );
    this.expirySelect.addEventListener('change', () => {
      const expiry = LITTERBOX_EXPIRIES.find((e) => e.id === this.expirySelect.value);
      if (expiry) this.chat.bridge.prefs.setLitterboxExpiry(expiry.id);
    });
    this.expiryRow = h(
      'label',
      { class: 'setting select', title: 'Litterbox deletes uploads after this time; the link stops working then.' },
      h('span', null, 'Litterbox keeps files for'),
      this.expirySelect,
    );
    box.append(this.expiryRow);
    return box;
  }

  private applyPrefs(prefs: AppPrefs | null): void {
    if (!prefs) return;
    this.otherChats?.apply(prefs);
    for (const [key, input] of this.prefInputs) input.checked = prefs[key] === true;
    // "…only from people I've tagged" only means something when its notification is on.
    const mentionsOn = prefs.notifyMentions && (!this.android() || prefs.closeToTray);
    const whispersOn = prefs.notifyWhispers && (!this.android() || prefs.closeToTray);
    const mentionsTagged = this.prefInputs.get('notifyMentionsTaggedOnly');
    const whispersTagged = this.prefInputs.get('notifyWhispersTaggedOnly');
    if (mentionsTagged) mentionsTagged.disabled = !mentionsOn;
    if (whispersTagged) whispersTagged.disabled = !whispersOn;
    if (this.android()) {
      // Android only delivers notifications while staying connected in the background.
      for (const key of ['notifyMentions', 'notifyWhispers'] as const) {
        const input = this.prefInputs.get(key);
        if (!input) continue;
        input.disabled = !prefs.closeToTray;
        const row = input.closest<HTMLElement>('label');
        if (row) row.title = prefs.closeToTray ? '' : 'Turn on “Stay connected in the background” first';
      }
      this.prefNote.textContent = 'Notifications need “Stay connected in the background”.';
      this.prefNote.hidden = prefs.closeToTray;
    }
    const login = this.prefInputs.get('startAtLogin');
    if (login) login.disabled = !prefs.canStartAtLogin;
    if (!document.documentElement.classList.contains('platform-android')) this.prefNote.hidden = prefs.canStartAtLogin;
    if (prefs.uploadHost) this.uploadSelect.value = prefs.uploadHost;
    if (prefs.litterboxExpiry) this.expirySelect.value = prefs.litterboxExpiry;
    // Only relevant when Litterbox is the upload site.
    this.expiryRow.hidden = prefs.uploadHost !== 'litterbox';
  }

  private android(): boolean {
    return document.documentElement.classList.contains('platform-android');
  }

  private field(field: Field): HTMLElement {
    if (field.kind === 'check') {
      const input = h('input', { type: 'checkbox', name: field.key });
      input.addEventListener('change', () => {
        const value = field.inverted ? !input.checked : input.checked;
        this.chat.set(field.key, value);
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
      // Cache a committed edit before the app can quit, even if profile syncing has to wait.
      this.chat.saveSettings();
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
    void this.chat.updates.check();
    void this.chat.bridge.prefs.get().then((prefs) => this.applyPrefs(prefs));
    this.renderUpdate();
    this.fillSkins();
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
    const cookie = h('button', { class: 'btn', type: 'button' }, 'Log in with session cookies');
    cookie.title =
      'Sign in to destiny.gg in your normal browser (needed for Twitch, Google, Kick and X), then paste two cookies';
    cookie.addEventListener('click', () => c.bridge.auth.cookieLogin());
    const key = h('button', { class: 'btn', type: 'button' }, 'Log in with key');
    key.title = 'Use a destiny.gg login key (Profile › Developer)';
    key.addEventListener('click', () => c.bridge.auth.loginWithKey());
    const logout = h('button', { class: 'btn', type: 'button' }, 'Log out');
    logout.addEventListener('click', () => c.bridge.auth.logout());
    const reconnect = h('button', { class: 'btn', type: 'button' }, 'Reconnect');
    reconnect.addEventListener('click', () => c.reconnect());
    const phone = h('button', { class: 'btn', type: 'button' }, 'Log in on your phone');
    phone.title = 'Show this login as a QR code to scan with DGGr for Android';
    phone.addEventListener('click', () => c.bridge.auth.loginOnPhone());
    this.account.replaceChildren(
      h('p', { class: 'muted' }, c.authenticated ? `Logged in as ${c.user.displayName}.` : 'Not logged in.'),
      h(
        'div',
        { class: 'btn-row' },
        c.authenticated ? logout : login,
        c.authenticated ? null : cookie,
        c.authenticated ? null : key,
        c.authenticated && !this.android() ? phone : null,
        reconnect,
      ),
      h('p', { class: 'muted small' }, 'Settings sync with your destiny.gg profile when you are logged in.'),
    );
  }
}
