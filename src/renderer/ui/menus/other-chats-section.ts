// Settings › Power user: the switch for Kick and YouTube chat, and their
// options (shared/external-chats.ts). Desktop only. Keys typed here go
// straight to the main process, which encrypts them; this view never gets
// them back, only which ones are saved.

import {
  DEFAULT_EXTERNAL_CHATS,
  parseKickChannel,
  parseYouTubeStream,
  type ExternalChatPrefs,
  type ExternalKeyField,
  type ExternalSourceId,
} from '../../../shared/external-chats';
import type { AppPrefs, DesktopBridge } from '../../../shared/ipc';
import { h } from '../dom';

const KICK_DEVELOPER_PAGE = 'https://kick.com/settings/developer';
const GOOGLE_CREDENTIALS_PAGE = 'https://console.cloud.google.com/apis/credentials';

interface KeyInput {
  field: ExternalKeyField;
  label: string;
  input: HTMLInputElement;
}

export class OtherChatsSection {
  readonly el: HTMLElement;
  private prefs: ExternalChatPrefs = DEFAULT_EXTERNAL_CHATS;
  private saved = new Set<ExternalKeyField>();
  private readonly powerUser = h('input', { type: 'checkbox', name: 'app-powerUser' });
  private readonly details = h('div', { class: 'other-chats', hidden: true });
  private readonly showKick = h('input', { type: 'checkbox', name: 'app-kick-show' });
  private readonly showYouTube = h('input', { type: 'checkbox', name: 'app-youtube-show' });
  private readonly kickChannel = this.textInput('app-kick-channel', 'Channel name or kick.com link');
  private readonly youtubeStream = this.textInput('app-youtube-stream', 'Live stream link or video id');
  private readonly keyInputs: KeyInput[] = [];
  private readonly status: Record<ExternalSourceId, HTMLElement> = {
    kick: h('p', { class: 'muted small other-chats-status', role: 'status' }),
    youtube: h('p', { class: 'muted small other-chats-status', role: 'status' }),
  };

  constructor(private readonly bridge: DesktopBridge) {
    this.powerUser.addEventListener('change', () => this.update({ powerUser: this.powerUser.checked }));
    this.showKick.addEventListener('change', () =>
      this.update({ kick: { ...this.prefs.kick, show: this.showKick.checked } }),
    );
    this.showYouTube.addEventListener('change', () =>
      this.update({ youtube: { ...this.prefs.youtube, show: this.showYouTube.checked } }),
    );
    this.commitOnEnter(this.kickChannel, () => this.saveKickChannel());
    this.commitOnEnter(this.youtubeStream, () => this.saveYouTubeStream());

    this.details.append(
      h(
        'p',
        { class: 'muted small' },
        'Kick and YouTube chat use their official APIs with keys you create yourself. DGGr ships no keys of its own, and yours stay on this computer, encrypted. Connecting to Kick and YouTube comes in a later update; for now DGGr saves your choices and keys.',
      ),
      this.serviceBlock(
        'kick',
        'Kick',
        this.showKick,
        h('label', { class: 'setting text' }, h('span', null, 'Channel'), this.kickChannel),
        [
          ['kickClientId', 'Client ID'],
          ['kickClientSecret', 'Client secret'],
        ],
        'Create an app in Kick › Settings › Developer (needs 2FA). Its client ID and secret go here.',
        KICK_DEVELOPER_PAGE,
        'Open Kick developer settings',
      ),
      this.serviceBlock(
        'youtube',
        'YouTube',
        this.showYouTube,
        h('label', { class: 'setting text' }, h('span', null, 'Stream'), this.youtubeStream),
        [
          ['youtubeApiKey', 'API key'],
          ['youtubeClientId', 'OAuth client ID'],
          ['youtubeClientSecret', 'OAuth client secret'],
        ],
        'In a Google Cloud project, turn on the YouTube Data API v3 and create an API key (reading) and a “Desktop app” OAuth client (sending, later). Each project gets 10,000 quota units a day.',
        GOOGLE_CREDENTIALS_PAGE,
        'Open Google Cloud credentials',
      ),
    );
    this.el = h(
      'section',
      { class: 'settings-section settings-power-user' },
      h('h4', null, 'Power user'),
      h(
        'label',
        {
          class: 'setting check',
          title: 'Adds Kick and YouTube chat to this chat, with your own API keys. Off: DGGr is destiny.gg chat only.',
        },
        this.powerUser,
        h('span', null, 'Power user features: Kick and YouTube chat'),
      ),
      this.details,
    );
  }

  apply(prefs: AppPrefs): void {
    this.prefs = prefs.externalChats ?? DEFAULT_EXTERNAL_CHATS;
    this.saved = new Set(prefs.externalKeysSaved ?? []);
    this.powerUser.checked = this.prefs.powerUser;
    this.details.hidden = !this.prefs.powerUser;
    this.showKick.checked = this.prefs.kick.show;
    this.showYouTube.checked = this.prefs.youtube.show;
    if (document.activeElement !== this.kickChannel) this.kickChannel.value = this.prefs.kick.channel;
    if (document.activeElement !== this.youtubeStream) this.youtubeStream.value = this.prefs.youtube.stream;
    for (const k of this.keyInputs) {
      k.input.placeholder = this.saved.has(k.field) ? 'Saved (type to replace)' : 'Not set';
    }
  }

  private update(patch: Partial<ExternalChatPrefs>): void {
    this.prefs = { ...this.prefs, ...patch };
    this.bridge.prefs.setExternalChats(this.prefs);
  }

  private saveKickChannel(): void {
    const raw = this.kickChannel.value.trim();
    const channel = raw ? parseKickChannel(raw) : '';
    if (channel === null) {
      this.status.kick.textContent = 'That isn’t a Kick channel name or link.';
      return;
    }
    this.status.kick.textContent = '';
    this.kickChannel.value = channel;
    if (channel !== this.prefs.kick.channel) this.update({ kick: { ...this.prefs.kick, channel } });
  }

  private saveYouTubeStream(): void {
    const raw = this.youtubeStream.value.trim();
    const stream = raw ? parseYouTubeStream(raw) : '';
    if (stream === null) {
      this.status.youtube.textContent = 'That isn’t a YouTube video link or id.';
      return;
    }
    this.status.youtube.textContent = '';
    this.youtubeStream.value = stream;
    if (stream !== this.prefs.youtube.stream) this.update({ youtube: { ...this.prefs.youtube, stream } });
  }

  private async saveKeys(source: ExternalSourceId): Promise<void> {
    const api = this.bridge.externalChats;
    if (!api) return;
    const typed = this.keyInputs.filter((k) => k.input.value.trim() && k.field.startsWith(source));
    if (typed.length === 0) {
      this.status[source].textContent = 'Type a key first.';
      return;
    }
    const failed: string[] = [];
    for (const k of typed) {
      if (await api.setKey(k.field, k.input.value.trim())) k.input.value = '';
      else failed.push(k.label);
    }
    this.status[source].textContent = failed.length
      ? `Not saved: ${failed.join(', ')}. Check that you copied the whole key. If it is right, this computer can’t store it encrypted.`
      : 'Saved.';
  }

  private async removeKeys(source: ExternalSourceId): Promise<void> {
    const ok = (await this.bridge.externalChats?.removeKeys(source)) === true;
    for (const k of this.keyInputs) if (k.field.startsWith(source)) k.input.value = '';
    this.status[source].textContent = ok ? 'Keys removed.' : 'The keys couldn’t be removed.';
  }

  private serviceBlock(
    source: ExternalSourceId,
    name: string,
    show: HTMLInputElement,
    target: HTMLElement,
    fields: [ExternalKeyField, string][],
    help: string,
    helpUrl: string,
    helpLabel: string,
  ): HTMLElement {
    const keys = fields.map(([field, label]) => {
      const input = h('input', {
        type: 'password',
        class: 'form-control',
        name: `app-key-${field}`,
        autocomplete: 'off',
        spellcheck: 'false',
        'aria-label': `${name} ${label}`,
      });
      this.keyInputs.push({ field, label, input });
      this.commitOnEnter(input, () => void this.saveKeys(source), false);
      return h('label', { class: 'setting text' }, h('span', null, label), input);
    });
    const save = h('button', { class: 'btn', type: 'button' }, `Save ${name} keys`);
    save.addEventListener('click', () => void this.saveKeys(source));
    const remove = h('button', { class: 'btn', type: 'button' }, 'Remove keys');
    remove.addEventListener('click', () => void this.removeKeys(source));
    const open = h('button', { class: 'btn btn-link', type: 'button' }, helpLabel);
    open.addEventListener('click', () => this.bridge.openExternal(helpUrl));
    return h(
      'div',
      { class: 'other-chat', dataset: { source } },
      h('h5', null, name),
      h('label', { class: 'setting check' }, show, h('span', null, `Show ${name} chat`)),
      target,
      ...keys,
      h('div', { class: 'setting other-chats-actions' }, save, remove),
      h('p', { class: 'muted small' }, help, ' ', open),
      this.status[source],
    );
  }

  private textInput(name: string, placeholder: string): HTMLInputElement {
    return h('input', {
      type: 'text',
      class: 'form-control',
      name,
      placeholder,
      autocomplete: 'off',
      spellcheck: 'false',
    });
  }

  private commitOnEnter(input: HTMLInputElement, commit: () => void, onBlur = true): void {
    if (onBlur) input.addEventListener('blur', commit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      }
    });
  }
}
