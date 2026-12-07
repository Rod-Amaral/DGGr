// Settings › Power user: the switch for Kick and YouTube chat, and their
// options (shared/external-chats.ts). Desktop only. Keys typed here go
// straight to the main process, which encrypts them; this view never gets
// them back, only which ones are saved.

import {
  DEFAULT_EXTERNAL_CHATS,
  DEFAULT_SHORTCUTS,
  KICK_REDIRECT_URI,
  KICK_WEBHOOK_ADDRESS,
  KICK_WEBHOOK_HOST,
  KICK_WEBHOOK_PORT,
  parseKickChannel,
  parseExternalStatus,
  parseNgrokStatus,
  isNgrokPath,
  parseYouTubeStream,
  RESERVED_SHORTCUTS,
  shortcutFromEvent,
  shortcutLabel,
  YOUTUBE_POLL_SECONDS,
  youtubeHoursPerDay,
  type ExternalChatPrefs,
  type ExternalKeyField,
  type KickMute,
  type ExternalSourceId,
  type SendShortcuts,
} from '../../../shared/external-chats';
import type { AppPrefs, DesktopBridge } from '../../../shared/ipc';
import { h } from '../dom';

const KICK_DEVELOPER_PAGE = 'https://kick.com/settings/developer';
const NGROK_SIGNUP = 'https://ngrok.com';
const NGROK_DASHBOARD = 'https://dashboard.ngrok.com';
const GOOGLE_NEW_PROJECT = 'https://console.cloud.google.com/projectcreate';
const GOOGLE_YOUTUBE_API = 'https://console.cloud.google.com/apis/library/youtube.googleapis.com';
const GOOGLE_CREDENTIALS_PAGE = 'https://console.cloud.google.com/apis/credentials';
const GOOGLE_CONSENT_SCREEN = 'https://console.cloud.google.com/apis/credentials/consent';
const GOOGLE_AUDIENCE = 'https://console.cloud.google.com/auth/audience';

/** One step of a setup guide: text, buttons that open a page, and values to copy. */
type GuidePart = string | { open: string; url: string } | { copy: string } | { b: string };

const KICK_GUIDE: GuidePart[][] = [
  [
    'Turn on two-factor authentication for your Kick account (Kick › Settings › Security). Kick needs it before you can create an app.',
  ],
  ['Open ', { open: 'Kick developer settings', url: KICK_DEVELOPER_PAGE }, ' and create an app.'],
  [{ b: 'Application name:' }, ' letters and numbers only, no spaces. For example ', { b: 'DGGrPersonal' }, '.'],
  [{ b: 'Redirect URL:' }, ' ', { copy: KICK_REDIRECT_URI }],
  [
    { b: 'Scopes:' },
    ' tick ',
    { b: 'Read channel information' },
    ', ',
    { b: 'Write to Chat feed' },
    ' and ',
    { b: 'Subscribe to events' },
    ' for the app’s chat webhook. DGGr uses an app token for events. To use /ban, /timeout and /unban in Kick chat, also tick the permission to ban users. “Read user information” is always on. Leave the rest off.',
  ],
  [
    'Create the app. Copy its ',
    { b: 'Client ID' },
    ' and ',
    { b: 'Client Secret' },
    ' below and click Save Kick keys.',
  ],
  [
    { b: 'Get a tunnel' },
    ' so Kick can reach DGGr on this computer. Create a free account at ',
    { open: 'ngrok.com', url: NGROK_SIGNUP },
    ', then install ngrok in PowerShell (reopen PowerShell afterwards):',
    { copy: 'winget install ngrok -s msstore' },
  ],
  [
    'In the ',
    { open: 'ngrok dashboard', url: NGROK_DASHBOARD },
    ', copy ',
    { b: 'Your Authtoken' },
    ' and run this once with it (it’s like a password; keep it to yourself):',
    { copy: 'ngrok config add-authtoken YOUR_TOKEN' },
  ],
  [
    'Start the tunnel and leave the window open while you read Kick chat:',
    { copy: `ngrok http ${KICK_WEBHOOK_HOST}:${KICK_WEBHOOK_PORT}` },
    'ngrok uses your account’s free fixed domain on its own. The address is on the ',
    { b: 'Forwarding' },
    ' line, like https://something.ngrok-free.app, and stays the same every time. Easier: tick ',
    { b: 'Start ngrok with DGGr' },
    ' below, and DGGr starts ngrok with Kick chat (also after a restart) and shows the address.',
  ],
  [
    'Open your Kick app for editing (if the options are greyed out, you’re not editing yet), turn on ',
    { b: 'Enable webhooks' },
    ', enter that https address and save. It doesn’t change, so this is a one-time step.',
  ],
  [
    'Enter the ',
    { b: 'Channel' },
    ' below (or choose ',
    { b: 'My channel' },
    ' once you’ve signed in, step 12) and tick Show Kick chat. The status says “Subscribed…” and turns green when the first message arrives. Next time, just start the tunnel (step 9) and open DGGr.',
  ],
  [
    { b: 'To send messages:' },
    ' click ',
    { b: 'Sign in to Kick' },
    ', approve in your browser, and tick Send messages here.',
  ],
];
const KICK_GUIDE_EXTRA: GuidePart[] = [
  { b: 'No ngrok account?' },
  ' Cloudflare’s quick tunnel needs none, but its address changes every time it starts, so you’d update the webhook URL in Kick each time. Install it with',
  { copy: 'winget install --id Cloudflare.cloudflared' },
  'and start it with',
  { copy: `cloudflared tunnel --url ${KICK_WEBHOOK_ADDRESS}` },
  'It prints an https://….trycloudflare.com address to use as the webhook URL.',
];
const KICK_GUIDE_NOTE =
  'Treat the client secret like a password. If it leaks, regenerate it on Kick and save the new one here. DGGr only accepts messages signed by Kick, so the tunnel can’t be used to put anything else into your chat.';

const YOUTUBE_GUIDE: GuidePart[][] = [
  ['Create a Google Cloud project (', { open: 'new project', url: GOOGLE_NEW_PROJECT }, '), or pick one you have.'],
  ['Open ', { open: 'YouTube Data API v3', url: GOOGLE_YOUTUBE_API }, ' and click ', { b: 'Enable' }, '.'],
  [
    'In ',
    { open: 'Credentials', url: GOOGLE_CREDENTIALS_PAGE },
    ', choose ',
    { b: 'Create credentials › API key' },
    '. If Google asks “What data will you be accessing?”, choose ',
    { b: 'Public data' },
    ' (reading chat needs only the key). Copy the key (it starts with “AIza”) into ',
    { b: 'API key' },
    ' below and click Save YouTube keys.',
  ],
  [
    'Recommended: edit the key, choose ',
    { b: 'Restrict key' },
    ' under API restrictions and tick only YouTube Data API v3. A leaked key then can’t be used for anything else.',
  ],
  [
    'Paste a live stream’s link into ',
    { b: 'Stream' },
    ', press Enter, and tick Show YouTube chat. Streaming yourself? Choose ',
    { b: 'My stream' },
    ' after signing in with Google (next step): DGGr finds your live stream on its own.',
  ],
  [
    { b: 'To send messages:' },
    ' set up the ',
    { open: 'OAuth consent screen', url: GOOGLE_CONSENT_SCREEN },
    ' (Google Auth Platform). Choose ',
    { b: 'External' },
    ' and leave the app in ',
    { b: 'Testing' },
    '.',
  ],
  [
    'Add yourself as a tester: open ',
    { open: 'Audience', url: GOOGLE_AUDIENCE },
    ', and under ',
    { b: 'Test users' },
    ' click ',
    { b: 'Add users' },
    ', enter the Google account you’ll sign in with (the one with your YouTube channel) and save. Without this, Google says “Access blocked: … has not completed the Google verification process” (Error 403: access_denied).',
  ],
  [
    'In ',
    { open: 'Credentials', url: GOOGLE_CREDENTIALS_PAGE },
    ' choose ',
    { b: 'Create credentials › OAuth client ID › Desktop app' },
    '. If Google asks “What data will you be accessing?”, choose ',
    { b: 'User data' },
    ' this time (sending, My stream and moderation act as you). Copy its client ID and secret below. Save, click ',
    { b: 'Sign in with Google' },
    ', approve in your browser, and tick Send messages here.',
  ],
];
// Shown at the top of each guide, so it's read before the keys are made.
const KICK_KEEP_SAFE =
  'Keep your Client ID and Client Secret saved somewhere safe, such as a password manager. You’ll need them again if you reinstall DGGr or use another computer. Never share them or show them on stream: anyone with the secret can act as your Kick app.';
const YOUTUBE_KEEP_SAFE =
  'Keep your API key, OAuth client ID and client secret saved somewhere safe, such as a password manager. Google may show the client secret only once, when you create it, and you’ll need them again if you reinstall DGGr or use another computer. Never share them or show them on stream.';
const YOUTUBE_GUIDE_NOTE =
  'Each project gets 10,000 quota units a day; reading uses 5 per check. While the project is in “Testing”, Google ends your sign-in every 7 days.';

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
  private readonly muteRows = h('div');
  private readonly muteStatus = h('p', { class: 'muted small', role: 'status', hidden: true });
  private readonly muteList = h(
    'div',
    { class: 'kick-mutes', hidden: true },
    h('h5', null, 'Muted Kick senders on this device'),
    this.muteRows,
    this.muteStatus,
  );
  private readonly showKick = h('input', { type: 'checkbox', name: 'app-kick-show' });
  private readonly showYouTube = h('input', { type: 'checkbox', name: 'app-youtube-show' });
  private readonly kickChannel = this.textInput('app-kick-channel', 'Channel name or kick.com link');
  private readonly startNgrok = h('input', { type: 'checkbox', name: 'app-kick-startNgrok' });
  private readonly ngrokPath = this.textInput(
    'app-kick-ngrokPath',
    'Found automatically (or the full path to ngrok.exe)',
  );
  private readonly ngrokPathRow = h(
    'label',
    { class: 'setting text', hidden: true },
    h('span', null, 'ngrok'),
    this.ngrokPath,
  );
  private readonly ngrokState = h('p', {
    class: 'other-chats-connection ngrok-status',
    role: 'status',
    dataset: { state: 'off' },
  });
  private readonly youtubeStream = this.textInput('app-youtube-stream', 'Live stream link or video id');
  private readonly pollSelect = h(
    'select',
    { class: 'form-control', name: 'app-youtube-poll' },
    YOUTUBE_POLL_SECONDS.map((sec) =>
      h('option', { value: String(sec) }, `${sec} seconds (about ${youtubeHoursPerDay(sec)} hours a day)`),
    ),
  );
  private readonly connection: Record<ExternalSourceId, HTMLElement> = {
    kick: h('p', { class: 'other-chats-connection', role: 'status', dataset: { state: 'off' } }),
    youtube: h('p', { class: 'other-chats-connection', role: 'status', dataset: { state: 'off' } }),
  };
  private readonly sendBoxes: Record<ExternalSourceId, HTMLInputElement> = {
    kick: h('input', { type: 'checkbox', name: 'app-kick-send' }),
    youtube: h('input', { type: 'checkbox', name: 'app-youtube-send' }),
  };
  private readonly account: Record<ExternalSourceId, HTMLElement> = {
    kick: h('span', { class: 'other-chats-account' }),
    youtube: h('span', { class: 'other-chats-account' }),
  };
  private readonly signButton: Record<ExternalSourceId, HTMLButtonElement> = {
    kick: h('button', { class: 'btn', type: 'button', name: 'app-kick-sign' }),
    youtube: h('button', { class: 'btn', type: 'button', name: 'app-youtube-sign' }),
  };
  private accounts: AppPrefs['externalAccounts'] = {};
  private readonly modeInputs: Record<ExternalSourceId, { mine: HTMLInputElement; other: HTMLInputElement }> = {
    kick: {
      mine: h('input', { type: 'radio', name: 'app-kick-mode', value: 'mine' }),
      other: h('input', { type: 'radio', name: 'app-kick-mode', value: 'channel' }),
    },
    youtube: {
      mine: h('input', { type: 'radio', name: 'app-youtube-mode', value: 'mine' }),
      other: h('input', { type: 'radio', name: 'app-youtube-mode', value: 'stream' }),
    },
  };
  /** The channel/stream field, shown only for "Another channel/stream". */
  private readonly targetRow: Record<ExternalSourceId, HTMLElement | null> = { kick: null, youtube: null };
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
    for (const source of ['kick', 'youtube'] as const) {
      this.sendBoxes[source].addEventListener('change', () =>
        this.update({ [source]: { ...this.prefs[source], send: this.sendBoxes[source].checked } }),
      );
      this.signButton[source].addEventListener('click', () => void this.toggleSignIn(source));
    }
    this.commitOnEnter(this.kickChannel, () => this.saveKickChannel());
    this.startNgrok.addEventListener('change', () =>
      this.update({ kick: { ...this.prefs.kick, startNgrok: this.startNgrok.checked } }),
    );
    this.commitOnEnter(this.ngrokPath, () => this.saveNgrokPath());
    bridge.externalChats?.onNgrokStatus((st) => this.showNgrok(st));
    this.commitOnEnter(this.youtubeStream, () => this.saveYouTubeStream());
    this.pollSelect.addEventListener('change', () => {
      const sec = Number(this.pollSelect.value);
      const pollSeconds = YOUTUBE_POLL_SECONDS.find((s) => s === sec);
      if (pollSeconds) this.update({ youtube: { ...this.prefs.youtube, pollSeconds } });
    });
    bridge.externalChats?.onStatus((st) => this.showStatus(st));

    this.details.append(
      h(
        'p',
        { class: 'muted small' },
        'Kick and YouTube chat use their official APIs with keys you create yourself. DGGr ships no keys of its own, and yours stay on this computer, encrypted. You can read both chats, and send to them once you sign in.',
      ),
      this.serviceBlock(
        'kick',
        'Kick',
        this.showKick,
        h(
          'div',
          null,
          this.modeChoice('kick', 'My channel (needs Kick sign-in)', 'Another channel'),
          (this.targetRow.kick = h('label', { class: 'setting text' }, h('span', null, 'Channel'), this.kickChannel)),
          h('label', { class: 'setting' }, this.startNgrok, ' Start ngrok with DGGr'),
          h(
            'p',
            { class: 'muted small ngrok-hint' },
            'Runs your ngrok (ngrok http 127.0.0.1:47822) while Kick chat is on, and stops it when you turn Kick chat off or quit DGGr. Set up ngrok first (guide steps 7 and 8).',
          ),
          this.ngrokPathRow,
          this.ngrokState,
        ),
        [
          ['kickClientId', 'Client ID'],
          ['kickClientSecret', 'Client secret'],
        ],
        this.guide('How to set up Kick', KICK_KEEP_SAFE, KICK_GUIDE, KICK_GUIDE_NOTE, KICK_GUIDE_EXTRA),
      ),
      this.serviceBlock(
        'youtube',
        'YouTube',
        this.showYouTube,
        h(
          'div',
          null,
          this.modeChoice('youtube', 'My stream (needs Google sign-in)', 'Another stream'),
          (this.targetRow.youtube = h(
            'label',
            { class: 'setting text' },
            h('span', null, 'Stream'),
            this.youtubeStream,
          )),
          h(
            'label',
            {
              class: 'setting select',
              title:
                'Each check uses 5 of your project’s 10,000 daily quota units. YouTube may ask DGGr to wait longer.',
            },
            h('span', null, 'Check for new messages every'),
            this.pollSelect,
          ),
        ),
        [
          ['youtubeApiKey', 'API key'],
          ['youtubeClientId', 'OAuth client ID'],
          ['youtubeClientSecret', 'OAuth client secret'],
        ],
        this.guide('How to set up YouTube', YOUTUBE_KEEP_SAFE, YOUTUBE_GUIDE, YOUTUBE_GUIDE_NOTE),
      ),
    );
    this.details.append(this.buildShortcuts());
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
      this.muteList,
    );
  }

  private showKickMutes(mutes: KickMute[]): void {
    this.muteList.hidden = mutes.length === 0;
    this.muteStatus.hidden = true;
    const rows = mutes.map(({ id, name }) => {
      const button = h(
        'button',
        { type: 'button', class: 'btn', dataset: { kickUnmute: String(id) }, 'aria-label': `Unmute ${name} in DGGr` },
        'Unmute',
      );
      button.addEventListener('click', async () => {
        if (!(await this.bridge.externalChats?.setKickMute(id, null))) {
          this.muteStatus.textContent = 'Could not save this change.';
          this.muteStatus.hidden = false;
        }
      });
      return h('div', { class: 'setting' }, h('span', null, name), button);
    });
    this.muteRows.replaceChildren(...rows);
  }

  apply(prefs: AppPrefs): void {
    this.showKickMutes(prefs.kickMutes ?? []);
    this.prefs = prefs.externalChats ?? DEFAULT_EXTERNAL_CHATS;
    this.saved = new Set(prefs.externalKeysSaved ?? []);
    this.powerUser.checked = this.prefs.powerUser;
    this.details.hidden = !this.prefs.powerUser;
    this.showKick.checked = this.prefs.kick.show;
    this.showYouTube.checked = this.prefs.youtube.show;
    this.accounts = prefs.externalAccounts ?? {};
    for (const source of ['kick', 'youtube'] as const) {
      const signedIn = this.accounts[source] !== undefined;
      const service = source === 'kick' ? 'Kick' : 'Google';
      this.sendBoxes[source].checked = this.prefs[source].send;
      this.account[source].textContent = signedIn
        ? `Signed in${this.accounts[source] ? ` as ${this.accounts[source]}` : ''}.`
        : 'Not signed in. Sending needs a sign-in.';
      if (this.pendingSignIn === source) continue;
      this.signButton[source].textContent = signedIn
        ? 'Sign out'
        : `Sign in ${source === 'kick' ? 'to Kick' : 'with Google'}`;
      this.signButton[source].dataset.signedIn = String(signedIn);
      this.signButton[source].title = signedIn
        ? `Forget the ${service} sign-in (your keys stay)`
        : `Opens ${service}’s sign-in page in your browser`;
    }
    if (document.activeElement !== this.kickChannel) this.kickChannel.value = this.prefs.kick.channel;
    this.startNgrok.checked = this.prefs.kick.startNgrok;
    this.ngrokPathRow.hidden = !this.prefs.kick.startNgrok;
    if (document.activeElement !== this.ngrokPath) this.ngrokPath.value = this.prefs.kick.ngrokPath;
    void this.bridge.externalChats
      ?.ngrokStatus()
      .then((st) => this.showNgrok(st))
      .catch(() => {});
    if (document.activeElement !== this.youtubeStream) this.youtubeStream.value = this.prefs.youtube.stream;
    for (const k of this.keyInputs) {
      k.input.placeholder = this.saved.has(k.field) ? 'Saved (type to replace)' : 'Not set';
    }
    this.pollSelect.value = String(this.prefs.youtube.pollSeconds);
    for (const source of ['kick', 'youtube'] as const) {
      const mine = this.prefs[source].mode === 'mine';
      this.modeInputs[source].mine.checked = mine;
      this.modeInputs[source].other.checked = !mine;
      const row = this.targetRow[source];
      if (row) row.hidden = mine;
    }
    for (const which of ['nextChat', 'allChats'] as const) {
      if (this.recording !== which) this.shortcutKeys[which].textContent = shortcutLabel(this.prefs.shortcuts[which]);
    }
    void this.bridge.externalChats
      ?.status()
      .then((list) => list.forEach((st) => this.showStatus(st)))
      .catch(() => {});
  }

  private showStatus(raw: unknown): void {
    const status = parseExternalStatus(raw);
    if (!status) return;
    const el = this.connection[status.source];
    el.dataset.state = status.state;
    el.textContent = status.detail;
  }

  private update(patch: Partial<ExternalChatPrefs>): void {
    this.prefs = { ...this.prefs, ...patch };
    this.bridge.prefs.setExternalChats(this.prefs);
  }

  /** The ngrok DGGr runs: its public address (with Copy) while up, or what's wrong. */
  private showNgrok(raw: unknown): void {
    const status = parseNgrokStatus(raw);
    if (!status) return;
    const el = this.ngrokState;
    const states = { off: 'off', starting: 'connecting', up: 'live', error: 'error' } as const;
    el.dataset.state = states[status.state];
    el.hidden = status.state === 'off';
    if (status.state !== 'up') {
      el.replaceChildren(status.detail);
      return;
    }
    const copy = h('button', { class: 'btn btn-small', type: 'button' }, 'Copy');
    copy.addEventListener('click', () => {
      void this.bridge.copyText?.(status.url).then((ok) => (copy.textContent = ok ? 'Copied' : 'Press Ctrl+C'));
    });
    el.replaceChildren(
      'ngrok is running at ',
      h('code', null, status.url),
      ' ',
      copy,
      h('br'),
      'This must be the webhook URL in your Kick app. It stays the same each time.',
    );
  }

  private saveNgrokPath(): void {
    const raw = this.ngrokPath.value.trim().replace(/^"|"$/g, '');
    if (raw && !isNgrokPath(raw)) {
      this.status.kick.textContent =
        'Enter the full path to ngrok.exe, for example C:\\Tools\\ngrok.exe, or leave it empty.';
      return;
    }
    this.status.kick.textContent = '';
    this.ngrokPath.value = raw;
    if (raw !== this.prefs.kick.ngrokPath) this.update({ kick: { ...this.prefs.kick, ngrokPath: raw } });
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

  /** The chat whose sign-in is waiting for the browser; its button cancels it meanwhile. */
  private pendingSignIn: ExternalSourceId | null = null;

  // -------------------------------------------------------------------------
  // Shortcuts: where the message box sends (chat.ts handles them)
  // -------------------------------------------------------------------------

  private readonly shortcutKeys: Record<keyof SendShortcuts, HTMLElement> = {
    nextChat: h('kbd', { class: 'shortcut-keys' }),
    allChats: h('kbd', { class: 'shortcut-keys' }),
  };
  private readonly shortcutChange: Record<keyof SendShortcuts, HTMLButtonElement> = {
    nextChat: h('button', { class: 'btn btn-small', type: 'button', name: 'app-shortcut-nextChat' }, 'Change'),
    allChats: h('button', { class: 'btn btn-small', type: 'button', name: 'app-shortcut-allChats' }, 'Change'),
  };
  private readonly shortcutStatus = h('p', { class: 'muted small other-chats-status', role: 'status' });
  private recording: keyof SendShortcuts | null = null;
  private stopRecording: (() => void) | null = null;

  private buildShortcuts(): HTMLElement {
    const row = (which: keyof SendShortcuts, label: string) => {
      const off = h(
        'button',
        { class: 'btn btn-small', type: 'button', name: `app-shortcut-${which}-off` },
        'Turn off',
      );
      const reset = h(
        'button',
        { class: 'btn btn-small', type: 'button', name: `app-shortcut-${which}-reset` },
        'Reset',
      );
      this.shortcutChange[which].addEventListener('click', () => this.record(which));
      off.addEventListener('click', () => this.setShortcut(which, ''));
      reset.addEventListener('click', () => this.setShortcut(which, DEFAULT_SHORTCUTS[which]));
      return h(
        'div',
        { class: 'setting shortcut-row', dataset: { shortcut: which } },
        h('span', { class: 'shortcut-name' }, label),
        this.shortcutKeys[which],
        this.shortcutChange[which],
        off,
        reset,
      );
    };
    return h(
      'div',
      { class: 'other-chat other-chat-shortcuts' },
      h('h5', null, 'Shortcuts'),
      h(
        'p',
        { class: 'muted small' },
        'Choose where the message box sends. Click Change and press the keys: Ctrl, Alt or Win with a key, or an F key alone. Esc cancels.',
      ),
      row('nextChat', 'Send to the next chat'),
      row('allChats', 'Send to all chats on/off'),
      this.shortcutStatus,
    );
  }

  private setShortcut(which: keyof SendShortcuts, value: string): void {
    this.stopRecording?.();
    this.update({ shortcuts: { ...this.prefs.shortcuts, [which]: value } });
    this.shortcutKeys[which].textContent = shortcutLabel(value);
    this.shortcutStatus.textContent = value ? `Saved: ${shortcutLabel(value)}.` : 'Turned off.';
  }

  /** Waits for the next key press and makes it the shortcut (Esc cancels). */
  private record(which: keyof SendShortcuts): void {
    this.stopRecording?.();
    this.recording = which;
    const button = this.shortcutChange[which];
    button.textContent = 'Press the keys…';
    this.shortcutKeys[which].textContent = '…';
    this.shortcutStatus.textContent = '';
    const onKey = (e: KeyboardEvent) => {
      // Ahead of the chat's own key handling, so the old shortcut doesn't fire meanwhile.
      e.preventDefault();
      e.stopPropagation();
      if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return; // wait for the key itself
      stop();
      if (e.key === 'Escape') return;
      const combo = shortcutFromEvent(e);
      const other = which === 'nextChat' ? 'allChats' : 'nextChat';
      // Zoom works by the character too (Ctrl and "+"), whatever key makes it on this layout.
      const zoomKey = (e.ctrlKey || e.metaKey) && ['+', '=', '-', '0'].includes(e.key);
      if (!combo) {
        this.shortcutStatus.textContent = `“${e.key}” can’t be a shortcut on its own. Use Ctrl, Alt or Win with a key, or an F key.`;
      } else if (RESERVED_SHORTCUTS.includes(combo) || zoomKey) {
        this.shortcutStatus.textContent = `DGGr already uses ${shortcutLabel(combo)}${zoomKey ? ` (it zooms: the key gives “${e.key}”)` : ''}. Pick other keys.`;
      } else if (this.prefs.shortcuts[other] === combo) {
        this.shortcutStatus.textContent = `${shortcutLabel(combo)} is already the other shortcut.`;
      } else {
        this.setShortcut(which, combo);
        // Says which character the key gives on this keyboard, as the label uses US key names.
        if (e.key.length === 1) this.shortcutStatus.textContent += ` (On your keyboard that key gives “${e.key}”.)`;
      }
    };
    const stop = () => {
      window.removeEventListener('keydown', onKey, true);
      this.recording = null;
      this.stopRecording = null;
      button.textContent = 'Change';
      this.shortcutKeys[which].textContent = shortcutLabel(this.prefs.shortcuts[which]);
    };
    this.stopRecording = stop;
    window.addEventListener('keydown', onKey, true);
  }

  private async toggleSignIn(source: ExternalSourceId): Promise<void> {
    const api = this.bridge.externalChats;
    if (!api) return;
    const button = this.signButton[source];
    if (this.pendingSignIn === source) {
      await api.cancelSignIn();
      return; // signIn() below resolves with "cancelled" and puts the button back
    }
    if (this.accounts[source] !== undefined) {
      const ok = await api.signOut(source);
      this.status[source].textContent = ok ? 'Signed out.' : 'Couldn’t sign out.';
      return;
    }
    this.pendingSignIn = source;
    const label = button.textContent;
    button.textContent = 'Cancel sign-in';
    button.title = 'Stop waiting for the browser';
    this.status[source].textContent = 'Finish signing in in your browser, or click Cancel sign-in.';
    try {
      const result = await api.signIn(source);
      this.status[source].textContent = result.ok ? 'Signed in.' : (result.error ?? 'Sign-in failed.');
    } finally {
      this.pendingSignIn = null;
      // apply() sets the real label when the sign-in changed something; otherwise put the old one back.
      if (button.textContent === 'Cancel sign-in') button.textContent = label;
    }
  }

  private serviceBlock(
    source: ExternalSourceId,
    name: string,
    show: HTMLInputElement,
    target: HTMLElement,
    fields: [ExternalKeyField, string][],
    guide: HTMLElement,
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
    return h(
      'div',
      { class: 'other-chat', dataset: { source } },
      h('h5', null, name),
      h('label', { class: 'setting check' }, show, h('span', null, `Show ${name} chat`)),
      this.connection[source],
      h(
        'label',
        {
          class: 'setting check',
          title: `Lets the message box send to ${name} (the icon in it, Ctrl+. and Ctrl+Shift+.)`,
        },
        this.sendBoxes[source],
        h('span', null, 'Send messages here'),
      ),
      guide,
      target,
      ...keys,
      h('div', { class: 'setting other-chats-actions' }, save, remove),
      h('div', { class: 'setting other-chats-actions' }, this.signButton[source], this.account[source]),
      this.status[source],
    );
  }

  /** "My channel/stream" or another one, by name. */
  private modeChoice(source: ExternalSourceId, mineLabel: string, otherLabel: string): HTMLElement {
    const { mine, other } = this.modeInputs[source];
    const set = () => {
      const mode = mine.checked ? 'mine' : source === 'kick' ? 'channel' : 'stream';
      this.update({ [source]: { ...this.prefs[source], mode } } as Partial<ExternalChatPrefs>);
      const row = this.targetRow[source];
      if (row) row.hidden = mine.checked;
    };
    mine.addEventListener('change', set);
    other.addEventListener('change', set);
    return h(
      'div',
      { class: 'setting mode-choice' },
      h('label', null, mine, h('span', null, mineLabel)),
      h('label', null, other, h('span', null, otherLabel)),
    );
  }

  /** A folded step-by-step guide, with buttons for the pages it mentions and values to copy. */
  private guide(
    title: string,
    keepSafe: string,
    steps: GuidePart[][],
    note: string,
    extra: GuidePart[] = [],
  ): HTMLElement {
    const part = (p: GuidePart): Node => {
      if (typeof p === 'string') return document.createTextNode(p);
      if ('b' in p) return h('b', null, p.b);
      if ('open' in p) {
        const link = h('button', { class: 'btn btn-link', type: 'button', title: p.url }, p.open);
        link.addEventListener('click', () => this.bridge.openExternal(p.url));
        return link;
      }
      const code = h('code', null, p.copy);
      const copy = h('button', { class: 'btn btn-small', type: 'button' }, 'Copy');
      copy.addEventListener('click', () => {
        const write = this.bridge.copyText
          ? this.bridge.copyText(p.copy).then((ok) => {
              if (!ok) throw new Error('not copied');
            })
          : navigator.clipboard.writeText(p.copy);
        void write
          .then(() => (copy.textContent = 'Copied'))
          .catch(() => {
            // If copying failed, selecting the text lets Ctrl+C work instead.
            const range = document.createRange();
            range.selectNodeContents(code);
            getSelection()?.removeAllRanges();
            getSelection()?.addRange(range);
            copy.textContent = 'Press Ctrl+C';
          });
      });
      return h('span', { class: 'guide-copy' }, code, ' ', copy);
    };
    return h(
      'details',
      { class: 'other-chat-guide' },
      h('summary', null, title),
      h('p', { class: 'guide-keep-safe', role: 'note' }, h('b', null, 'Keep your keys: '), keepSafe),
      h(
        'ol',
        null,
        steps.map((step) => h('li', null, step.map(part))),
      ),
      extra.length ? h('p', { class: 'guide-extra' }, extra.map(part)) : null,
      h('p', { class: 'muted small' }, note),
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
