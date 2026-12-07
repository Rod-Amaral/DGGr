// Adapted in part (chat protocol handling and commands) from destinygg/chat-gui by destiny.gg,
// CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). See LICENSE.md.

import * as linkify from 'linkifyjs';
import { FEEDBACK_NICK, FEEDBACK_NOTE } from '../shared/feedback';
import {
  DEFAULT_EXTERNAL_CHATS,
  effectiveTarget,
  EXTERNAL_SOURCES,
  matchesShortcut,
  nextChat,
  nextTarget,
  normalizeExternalMessage,
  sendableSources,
  parseExternalStatus,
  shortcutLabel,
  shownSources,
  SOURCE_LABELS,
  type ExternalChatPrefs,
  type ExternalChatMessage,
  type ExternalSourceId,
  type SendTarget,
} from '../shared/external-chats';
import type { AppPrefs, ClientConfig, DesktopBridge } from '../shared/ipc';
import {
  isKickModerationCommand,
  isYouTubeModerationCommand,
  KICK_MODERATION_HELP,
  YOUTUBE_MODERATION_HELP,
} from '../shared/moderation';
import { Api } from './core/api';
import { GitHubChecks } from './ui/github-checks';
import {
  adminHelp,
  commandAutocomplete,
  getSlashCommand,
  parseFlags,
  removeSlashCommand,
  userHelp,
} from './core/commands';
import { DggEmoteProvider } from './core/emotes/dgg-provider';
import { EmoteRegistry } from './core/emotes/registry';
import { SkinEmoteProvider, SkinManager } from './ui/skins';
import { UpdateChecker } from './ui/update-check';
import { PolicyUpdates } from './ui/policy-updates';
import { FlairRegistry, parseFlairs } from './core/flairs';
import { parsePollFlags, parseQuestionAndTime } from './core/poll-parse';
import { hasReportTime } from '../shared/message-report';
import { isObject, type MsgData, type UserData } from './core/protocol';
import { escapeRegex, nickMessageRegex, nickRegex, nsflRegex, nsfwRegex } from './core/regex';
import {
  PENDING_KEY,
  resolveSettings,
  SETTINGS_KEY,
  SETTINGS_DEFAULTS,
  Store,
  SYNCED_KEY,
  upgradeSettings,
  type SettingsMap,
  type SettingValue,
} from './core/settings';
import { SettingsSync } from './core/settings-sync';
import { DggSource } from './core/source';
import { ERROR_STRINGS, HINTS, MESSAGE_REJECTED_ERRORS, TAG_COLORS } from './core/strings';
import { convertToHashLink, MISSING_ARG_ERROR } from './core/text/hashlink';
import { formatFull, isValidTimestampFormat, parseTimeInterval, toTime } from './core/time';
import { ChatUser, Roles } from './core/user';
import { Autocomplete } from './ui/autocomplete';
import { ChatWindow } from './ui/chat-window';
import { h, safeHref } from './ui/dom';
import { EventBar } from './ui/event-bar';
import { ChatInput } from './ui/input';
import { LayoutView } from './ui/layout';
import { closeMenus, MenuManager } from './ui/menus/menu';
import {
  ChatMessage,
  ComboMessage,
  DeathMessage,
  EventMessage,
  SystemMessage,
  UserMessage,
  type MessageType,
  type RenderContext,
  ExternalMessage,
} from './ui/messages';
import { MutedTimer } from './ui/muted-timer';
import { PinnedView } from './ui/pinned';
import { PollView } from './ui/poll';
import { SendTargetButton } from './ui/send-target';
import { UserFocus } from './ui/focus';
import { setupDropUpload } from './ui/drop-upload';
import {
  DEFAULT_UPLOAD_HOST,
  IMGUR_MANUAL_UPLOAD,
  isPasteUploadType,
  PASTE_UPLOAD_MAX_BYTES,
  PASTE_UPLOAD_MAX_FILES,
  uploadHost,
  type UploadHost,
} from '../shared/uploads';

export interface WhisperConversation {
  id: number | null;
  nick: string;
  username: string;
  unread: number;
  open: boolean;
  lastMessage: string;
  timestamp: number | string | null;
  lastMessageFromMe: boolean;
}

// This map also holds whisper tabs keyed by nickname. Reserve a key outside the nickname alphabet.
const MAIN = '#public';
const EXTERNAL_CHAT_CHOICES = EXTERNAL_SOURCES.map((source) => SOURCE_LABELS[source]).join(' or ');
/** Away from the app at least this long: coming back shows the latest messages, not where you left off. */
const LATEST_AFTER_AWAY_MS = 60_000;
/** A notification tap this recent decides where the chat is scrolled on return. */
const NOTIFICATION_JUMP_MS = 3000;
/** Kept mentions are let go this long after returning (a tap on their notification comes first). */
const RELEASE_KEPT_MS = 10_000;

export class Chat implements RenderContext {
  readonly api: Api;
  readonly source: DggSource;
  readonly emotes = new EmoteRegistry();
  readonly flairs = new FlairRegistry();
  config: ClientConfig = {
    wsUrl: 'wss://chat.destiny.gg/ws',
    cdn: 'https://cdn.destiny.gg',
    cacheKey: '',
    dggOrigin: 'https://www.destiny.gg',
    banAppealUrl: null,
    profilePhotos: {},
    amazonTags: null,
  };

  user = new ChatUser();
  authenticated = false;
  users = new Map<string, ChatUser>();
  settings: SettingsMap = new Map(SETTINGS_DEFAULTS);
  ignoring = new Set<string>();
  taggedNicks = new Map<string, string>();
  taggedNotes = new Map<string, string>();
  favoriteEmotes = new Set<string>();
  whispers = new Map<string, WhisperConversation>();
  windows = new Map<string, ChatWindow>();
  /**
   * An extra desktop window (File › New Window): it starts with the main
   * window's chat settings and skin, and keeps its own changes to itself while
   * it's open. Nothing it changes is saved or uploaded to the dgg profile.
   */
  readonly isExtraWindow = new URLSearchParams(globalThis.location?.search ?? '').get('window') === 'extra';
  unresolved: UserMessage[] = [];
  backlogLoading = false;
  /** Server time of the newest chat line seen: history lines after it were missed while disconnected. */
  private lastSeenAt: number | null = null;
  /** During a history replay: lastSeenAt from before it (null on the first connection). */
  private missedAfter: number | null = null;
  /** The line being added came in through a history replay but was never seen (it may notify). */
  private missedLine = false;
  /** When the app left the screen (Android, setAppActive); null while it's on screen. */
  private awaySince: number | null = null;
  /** The platform closed or restarted the connection on purpose: no status lines for it (reconnect). */
  private quietConnection = false;
  private notificationJumpAt = 0;
  private releaseKeptTimer: ReturnType<typeof setTimeout> | null = null;
  subonly = 0;
  replyUsername: string | null = null;
  watchingFocus = false;
  lastEmbedHash = '';
  showMotd = true;
  hintIndex = -1;
  spotlights = new Map<string, Record<string, unknown>>();

  private ignoreRegex: RegExp | null = null;
  private highlightSelf: RegExp | null = null;
  private highlightCustom: RegExp | null = null;
  private highlightNicks: RegExp | null = null;
  private readonly settingsSync: SettingsSync;
  private busyStalk = false;
  private busyMentions = false;
  private cssLinks = new Map<string, { loaded?: HTMLLinkElement; pending?: HTMLLinkElement }>();

  // UI
  readonly layout: LayoutView;
  readonly skins: SkinManager;
  readonly updates: UpdateChecker;
  readonly policies: PolicyUpdates;
  readonly mainWindow: ChatWindow;
  readonly input: ChatInput;
  readonly autocomplete: Autocomplete;
  readonly menus: MenuManager;
  readonly poll: PollView;
  readonly eventBar: EventBar;
  readonly pinned: PinnedView;
  readonly focus: UserFocus;
  readonly mutedTimer: MutedTimer;

  constructor(
    readonly bridge: DesktopBridge,
    root: HTMLElement,
  ) {
    this.api = new Api((req) => bridge.http(req));
    this.settingsSync = new SettingsSync(Store, (entries) => this.api.saveSettings(entries));
    this.source = new DggSource(bridge.ws);
    // Skin emotes first: providers added later win, so destiny.gg's emotes keep their codes.
    const skinEmotes = new SkinEmoteProvider();
    this.emotes.addProvider(skinEmotes);
    this.emotes.addProvider(
      new DggEmoteProvider(this.api, () => ({ base: this.config.cdn, cacheKey: this.config.cacheKey })),
    );

    this.loadCachedSettings();

    this.layout = new LayoutView(root);
    this.skins = new SkinManager(this, skinEmotes);
    const github = new GitHubChecks((request) => this.bridge.http(request));
    this.updates = new UpdateChecker(this, github);
    this.policies = new PolicyUpdates(this, github);
    this.focus = new UserFocus(this);
    this.mainWindow = new ChatWindow(MAIN, 'destiny.gg', this.num('maxlines'), undefined, 'main');
    this.mainWindow.on('remove', (removed) => {
      if (!this.unresolved.length) return;
      // A future echo must be rendered if its optimistic line has already scrolled out.
      const discarded = new Set(removed);
      this.unresolved = this.unresolved.filter((message) => !discarded.has(message));
    });
    this.addWindow(MAIN, this.mainWindow);
    this.autocomplete = new Autocomplete(this);
    this.input = new ChatInput(this);
    this.mutedTimer = new MutedTimer(this);
    this.poll = new PollView(this);
    this.eventBar = new EventBar(this);
    this.pinned = new PinnedView(this);
    this.menus = new MenuManager(this);
    this.windowToFront(MAIN);
    this.bindSource();
    this.applySettings(false);
    this.setUser(null);
  }

  // -------------------------------------------------------------------------
  // RenderContext
  // -------------------------------------------------------------------------

  get self(): ChatUser {
    return this.user;
  }

  get timeFormat(): string {
    return this.str('timestampformat') || 'HH:mm';
  }

  setting(key: string): unknown {
    return this.settings.get(key);
  }

  hasModPowers(): boolean {
    return this.user.hasModPowers();
  }

  /** 0 remove, 1 <censored>, 2 nothing. Same fallback as the website (unset = 1). */
  showRemoved(): number {
    const v = this.settings.get('showremoved');
    const n = parseInt(String(v || '1'), 10);
    return n === 0 || n === 1 || n === 2 ? n : 1;
  }

  bool(key: string): boolean {
    return this.settings.get(key) === true;
  }

  num(key: string): number {
    const v = Number(this.settings.get(key));
    return Number.isFinite(v) ? v : Number(SETTINGS_DEFAULTS.get(key) ?? 0);
  }

  str(key: string): string {
    const v = this.settings.get(key);
    return typeof v === 'string' ? v : String(SETTINGS_DEFAULTS.get(key) ?? '');
  }

  list<T = string>(key: string): T[] {
    const v = this.settings.get(key);
    return Array.isArray(v) ? ([...v] as T[]) : [];
  }

  // -------------------------------------------------------------------------
  // Startup
  // -------------------------------------------------------------------------

  async start(): Promise<void> {
    this.status('Welcome to chat!');
    void this.skins.load();
    // Android: back to the app, often many times an hour; the lookup is limited (update-check.ts).
    const android = document.documentElement.classList.contains('platform-android');
    this.bridge.onWindowShown(() => void this.updates.check({ onReturn: android }));
    this.updates.start();
    this.policies.start();
    this.source.beforeConnect = async (isCurrent) => {
      const previousKey = this.config.cacheKey;
      try {
        const config = await this.bridge.clientConfig();
        if (!isCurrent()) return;
        this.config = config;
        this.api.origin = this.config.dggOrigin;
      } catch {
        /* keep previous */
      }
      if (!isCurrent()) return;
      // Check the official provider separately because a skin can supply emotes before the CDN responds.
      if (
        !this.emotes.hasLoadedProvider('dgg') ||
        this.flairs.list.length === 0 ||
        previousKey !== this.config.cacheKey
      ) {
        await this.loadEmotesAndFlairs();
      } else {
        this.loadAssetStylesheets();
      }
      return this.config.wsUrl;
    };
    // App preferences the chat itself shows (emotes as text).
    void this.bridge.prefs
      .get()
      .then((p) => this.applyAppPrefs(p))
      .catch(() => {});
    this.bridge.prefs.onChanged((p) => this.applyAppPrefs(p));
    // Power-user chats (Kick, YouTube): their lines come from the main process.
    this.bridge.externalChats?.onMessage((m) => this.addExternalMessage(m));
    this.bridge.externalChats?.onKickHistory((action) => this.pruneKickHistory(action === 'clear'));
    this.bridge.externalChats?.onStatus((st) => this.onExternalStatus(st));
    this.bridge.auth.onChanged(() => {
      this.settingsSync.pause();
      this.reconnect();
    });
    this.bridge.onNotificationClick(({ kind, nick, ref }) => this.onNotificationClick(kind, nick, ref));
    this.bridge.upload.onLinks((urls) => this.insertUploadLinks(urls));
    this.bridge.upload.onBrowserOpen?.((opened) =>
      this.info(
        opened
          ? 'Imgur opened in your browser. Upload your file there, then copy the link and paste it into your message.'
          : 'DGGr could not open your browser. Visit https://imgur.com/upload to upload your file and copy its link.',
      ),
    );
    // Desktop: files dropped anywhere on the window upload like a paste (Android has no drag and drop).
    if (!document.documentElement.classList.contains('platform-android')) {
      setupDropUpload(this.layout.root, {
        dropUploadOn: () => this.pasteUploadOn,
        uploadSite: () => this.uploadSite,
        uploadDropped: (files) => this.uploadDropped(files),
      });
    }
    this.bridge.onMenuCommand((command) => {
      if (command === 'reconnect') this.reconnect();
      else if (command === 'open-about') this.menus.get('about')?.open();
      else if (command === 'open-settings') this.menus.toggle('settings');
      else if (command === 'open-skins') this.menus.get('skins')?.show();
      else if (command === 'focus-input') this.input.focus();
      else if (command === 'feedback') this.openFeedback();
      else if (command === 'send-next-chat') this.sendToNextChat();
      else if (command === 'send-toggle-all') this.toggleSendToAll();
    });
    // The user's shortcuts for where to send (Settings › Power user; default Ctrl+. and
    // Ctrl+Shift+.), shown in View › Chat Sources and handled here, by physical key.
    document.addEventListener('keydown', (e) => {
      if (!this.externalChats.powerUser || !this.mainWindow.visible || e.repeat) return;
      const { nextChat, allChats } = this.externalChats.shortcuts;
      if (matchesShortcut(nextChat, e)) {
        e.preventDefault();
        this.sendToNextChat();
      } else if (matchesShortcut(allChats, e)) {
        e.preventDefault();
        this.toggleSendToAll();
      }
    });
    await this.source.connect();
  }

  /**
   * Starts the connection over. `quiet` (Android: back from the background, a
   * network switch) leaves out the "Disconnected." / "Connecting ..." /
   * "Connected as ..." lines: the platform did this on purpose, and a red
   * "Disconnected." as the newest line after every app switch looked like a
   * fault. A failed reconnect is still reported.
   */
  reconnect(options: { quiet?: boolean } = {}): void {
    this.quietConnection = options.quiet === true;
    this.source.disconnect();
    void this.source.connect();
  }

  /** Android: closes the connection while the app is in the background, without a "Disconnected." line. */
  pauseConnection(): void {
    this.quietConnection = true;
    this.source.disconnect();
  }

  async loadEmotesAndFlairs(): Promise<void> {
    const before = new Set(this.emotes.prefixes);
    await this.emotes.loadAll();
    this.loadAssetStylesheets();
    const now = new Set(this.emotes.prefixes);
    for (const p of before) if (!now.has(p)) this.autocomplete.remove(p);
    this.refreshEmoteAutocomplete();

    const flairBase = `${this.config.cdn}/flairs`;
    const key = encodeURIComponent(this.config.cacheKey);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const flairs = parseFlairs(await this.api.getJson(`${flairBase}/flairs.json?_=${key}`, false));
        if (flairs.length > 0) {
          this.flairs.set(flairs);
          for (const w of this.windows.values()) this.updateFlairColors(w);
          break;
        }
      } catch {
        /* retry, then keep the previous flairs */
      }
    }
    this.menus.get('emotes')?.invalidate();
    this.menus.get('users')?.redraw();
  }

  private loadAssetStylesheets(): void {
    for (const provider of this.emotes.getProviders()) {
      provider.stylesheets().forEach((url, i) => this.loadCss(url, `${provider.id}-${i}`));
    }
    this.loadCss(`${this.config.cdn}/flairs/flairs.css?_=${encodeURIComponent(this.config.cacheKey)}`, 'flairs');
  }

  /** Adds a stylesheet; replaces the previous one with the same key once loaded. */
  loadCss(url: string, key: string): void {
    const href = new URL(url, location.href).href;
    const { loaded, pending } = this.cssLinks.get(key) ?? {};
    if (pending?.href === href) return;
    pending?.remove();
    if (loaded?.href === href) {
      this.cssLinks.set(key, { loaded });
      return;
    }
    const link = h('link', { rel: 'stylesheet', href: url, dataset: { chatCss: key } }) as HTMLLinkElement;
    const request = { loaded, pending: link };
    this.cssLinks.set(key, request);
    link.addEventListener(
      'load',
      () => {
        if (this.cssLinks.get(key) !== request) return;
        loaded?.remove();
        this.cssLinks.set(key, { loaded: link });
      },
      { once: true },
    );
    link.addEventListener(
      'error',
      () => {
        // Keep the last good sheet and leave this URL eligible for a reconnect retry.
        link.remove();
        if (this.cssLinks.get(key) === request) this.cssLinks.set(key, { loaded });
      },
      { once: true },
    );
    // Remote emote/flair styles load after the app's own sheet, as on the
    // website, so their rules (name colours, emote sizes, animations) win
    // over the app's defaults at equal specificity.
    document.head.appendChild(link);
  }

  applyAppPrefs(prefs: AppPrefs | null): void {
    if (!prefs) return;
    this.layout.root.classList.toggle('emotes-as-text', prefs.emotesAsText === true);
    this.pasteUploadOn = prefs.pasteUpload === true;
    this.uploadSite = uploadHost(prefs.uploadHost);
    const nextChats = prefs.externalChats ?? DEFAULT_EXTERNAL_CHATS;
    const mutes = prefs.kickMutes ?? [];
    const addedMute = mutes.some((mute) => !this.kickMutedIds.has(mute.id));
    this.kickMutedIds = new Set(mutes.map((mute) => mute.id));
    const stoppedKick =
      this.externalChats.powerUser && this.externalChats.kick.show && !(nextChats.powerUser && nextChats.kick.show);
    if (stoppedKick || addedMute) this.pruneKickHistory(stoppedKick);
    this.externalChats = nextChats;
    this.signedIn = EXTERNAL_SOURCES.filter((s) => prefs.externalAccounts?.[s] !== undefined);
    // The source icon in front of each line only shows while more than one chat is on.
    this.layout.root.classList.toggle('chat-multi-source', shownSources(this.externalChats).length > 1);
    this.renderSendTarget();
  }

  /** Power-user chats the user is signed in to (for sending). */
  private signedIn: ExternalSourceId[] = [];
  /** The last single chat before "All", for Ctrl+Shift+. to go back to. */
  private lastSingleTarget: SendTarget = 'dgg';
  private sendTargetButton: SendTargetButton | null = null;

  /** Where the message box sends right now. Whisper windows always send to destiny.gg. */
  sendTarget(): SendTarget {
    return this.mainWindow.visible ? effectiveTarget(this.externalChats, this.signedIn) : 'dgg';
  }

  private setSendTarget(target: SendTarget): void {
    if (target !== 'all') this.lastSingleTarget = target;
    this.externalChats = { ...this.externalChats, sendTarget: target };
    this.bridge.prefs.setExternalChats(this.externalChats);
    this.renderSendTarget();
  }

  private renderSendTarget(): void {
    const wrap = this.layout.input.parentElement;
    if (!wrap) return;
    this.sendTargetButton ??= new SendTargetButton(wrap, () =>
      this.setSendTarget(nextTarget(this.sendTarget(), sendableSources(this.externalChats, this.signedIn))),
    );
    const visible = this.mainWindow.visible && sendableSources(this.externalChats, this.signedIn).length > 1;
    this.sendTargetButton.render(this.sendTarget(), visible);
  }

  /** Ctrl+. : the next chat to send to. */
  sendToNextChat(): void {
    if (!this.mainWindow.visible) return;
    const sendable = sendableSources(this.externalChats, this.signedIn);
    if (sendable.length < 2) {
      this.info(
        `Only destiny.gg can be sent to. Sign in to ${EXTERNAL_CHAT_CHOICES} and turn on “Send messages here” in Settings › Power user.`,
      );
      return;
    }
    this.setSendTarget(nextChat(this.sendTarget(), sendable));
  }

  /** Ctrl+Shift+. : "All" on, or back to the chat before it. */
  toggleSendToAll(): void {
    if (!this.mainWindow.visible) return;
    const sendable = sendableSources(this.externalChats, this.signedIn);
    if (sendable.length < 2) {
      this.info(
        `To send to all chats, sign in to ${EXTERNAL_CHAT_CHOICES} and turn on “Send messages here” in Settings › Power user.`,
      );
      return;
    }
    const current = this.sendTarget();
    if (current === 'all') {
      this.setSendTarget(sendable.includes(this.lastSingleTarget as never) ? this.lastSingleTarget : 'dgg');
    } else {
      this.lastSingleTarget = current;
      this.setSendTarget('all');
    }
  }

  // "All" marks the destiny.gg echo for a short time and merges YouTube copies by id.
  // Kick posts keep their own attributed entry, even when sent alongside a destiny.gg post.
  private allSends: { text: string; until: number }[] = [];
  private mergedExternal = new Set<string>();

  private isAllEcho(text: string): boolean {
    const now = Date.now();
    this.allSends = this.allSends.filter((s) => s.until > now);
    return this.allSends.some((s) => s.text === text);
  }

  private hideExternalCopy(key: string): void {
    this.mergedExternal.add(key);
    if (this.mergedExternal.size > 200) this.mergedExternal.delete(this.mergedExternal.values().next().value!);
  }

  /**
   * Sends a line to Kick and/or YouTube; shows it at once, or says what went wrong.
   * For YouTube, 'dgg' merges its copy with destiny.gg and 'first' allows a local echo. Kick always has its own row.
   */
  private async sendExternal(sources: ExternalSourceId[], text: string, all?: 'dgg' | 'first'): Promise<void> {
    const api = this.bridge.externalChats;
    if (!api) return;
    const kickGeneration = this.kickHistoryGeneration;
    let shown = false;
    await Promise.all(
      sources.map(async (source) => {
        const result = await api.send(source, text).catch(() => ({ ok: false, error: 'Something went wrong.' }));
        if (result.ok) {
          const message = 'message' in result ? result.message : null;
          if (!message) return;
          if (!all || source === 'kick') {
            if (source !== 'kick' || kickGeneration === this.kickHistoryGeneration)
              this.addExternalMessage(message, true);
            return;
          }
          if (all === 'first' && !shown && shownSources(this.externalChats).includes(message.source)) {
            shown = true;
            const line = new ExternalMessage(message);
            line.isown = true;
            line.allChats = true;
            this.addMessage(line, this.mainWindow);
          }
          this.hideExternalCopy(`${message.source}:${message.id}`);
        } else {
          this.error(`${SOURCE_LABELS[source]}: ${result.error ?? 'not sent.'}`, this.mainWindow);
        }
      }),
    );
  }

  /** /ban, /timeout or /unban while sending to Kick or YouTube: done there as the signed-in user. */
  private async moderate(source: ExternalSourceId, line: string): Promise<void> {
    const api = this.bridge.externalChats;
    if (!api) return;
    const label = SOURCE_LABELS[source];
    const result = await api.moderate(source, line).catch(() => ({ ok: false, error: 'Something went wrong.' }));
    if (result.ok) this.info(`${label}: ${'info' in result && result.info ? result.info : 'done.'}`);
    else this.error(`${label}: ${result.error ?? 'nothing was done.'}`, this.mainWindow);
  }

  /** The chats other than destiny.gg that "All" sends to. */
  private sendableExternal(): ExternalSourceId[] {
    return sendableSources(this.externalChats, this.signedIn).filter((s): s is ExternalSourceId => s !== 'dgg');
  }

  /** Power-user chats: what the user chose (app prefs, never synced to destiny.gg). */
  externalChats: ExternalChatPrefs = DEFAULT_EXTERNAL_CHATS;

  /**
   * A line from Kick or YouTube. Checked again here (the renderer trusts
   * nothing from outside), and dropped unless that chat is shown.
   */
  /** A power-user chat connected, stopped or needs the user: one info line in the chat. */
  onExternalStatus(raw: unknown): void {
    const status = parseExternalStatus(raw);
    if (!status || !status.detail || status.state === 'connecting') return;
    if (!shownSources(this.externalChats).includes(status.source)) return;
    const text = `${SOURCE_LABELS[status.source]} chat: ${status.detail}`;
    if (status.state === 'error') this.error(text, this.mainWindow);
    else this.info(text, this.mainWindow);
  }

  addExternalMessage(raw: unknown, own = false): boolean {
    const message: ExternalChatMessage | null = normalizeExternalMessage(raw);
    if (!message || !shownSources(this.externalChats).includes(message.source)) return false;
    // A YouTube copy may already be represented by an “All” echo.
    if (this.mergedExternal.has(`${message.source}:${message.id}`)) return false;
    if (message.source === 'kick' && (!message.channel || this.kickMutedIds.has(message.user.id ?? 0))) return false;
    const line = new ExternalMessage(message);
    if (line.kickExpiry !== null) {
      if (this.mainWindow.containsMessage(line)) return false;
      if (line.kickExpiry <= Date.now()) return false;
      this.scheduleKickExpiry(line.kickExpiry);
    }
    line.isown = own;
    this.addMessage(line, this.mainWindow);
    return true;
  }

  private kickMutedIds = new Set<number>();
  private kickHistoryGeneration = 0;
  private kickTimer: ReturnType<typeof setTimeout> | null = null;
  private nextKickExpiry = Infinity;

  private scheduleKickExpiry(deadline: number): void {
    if (deadline >= this.nextKickExpiry) return;
    if (this.kickTimer !== null) clearTimeout(this.kickTimer);
    this.nextKickExpiry = deadline;
    this.kickTimer = setTimeout(() => this.pruneKickHistory(false), Math.max(0, deadline - Date.now()));
  }

  private pruneKickHistory(clear: boolean): void {
    if (clear) this.kickHistoryGeneration++;
    if (this.kickTimer !== null) clearTimeout(this.kickTimer);
    this.kickTimer = null;
    this.nextKickExpiry = Infinity;
    const now = Date.now();
    const removed = new Set<ChatMessage>();
    let next = Infinity;
    for (const line of this.mainWindow.messages) {
      if (!(line instanceof ExternalMessage) || line.kickExpiry === null) continue;
      if (clear || line.kickExpiry <= now || this.kickMutedIds.has(line.external.user.id ?? 0)) removed.add(line);
      else next = Math.min(next, line.kickExpiry);
    }
    this.mainWindow.removeMessages(removed);
    this.scheduleKickExpiry(next);
  }

  /** The skin in use changed its emotes. */
  onSkinEmotesChanged(): void {
    const before = new Set(this.emotes.prefixes);
    this.emotes.setProviderEmotes('skin', this.skins.emoteProvider.emotes);
    const now = new Set(this.emotes.prefixes);
    for (const p of before) if (!now.has(p)) this.autocomplete.remove(p);
    this.refreshEmoteAutocomplete();
    this.menus?.get('emotes')?.invalidate();
  }

  refreshEmoteAutocomplete(): void {
    for (const e of this.emotes.all) {
      if (this.emotes.canUse(this.user, e)) this.autocomplete.add(e.prefix, true);
      else this.autocomplete.remove(e.prefix);
    }
  }

  // -------------------------------------------------------------------------
  // Users
  // -------------------------------------------------------------------------

  addUser(data: UserData | null | undefined): ChatUser | null {
    if (!data || typeof data.nick !== 'string' || !data.nick) return null;
    const normalized = data.nick.toLowerCase();
    let user = this.users.get(normalized);
    if (!user) {
      user = new ChatUser(data);
      this.users.set(normalized, user);
    } else {
      user.update(data);
    }
    return user;
  }

  setUser(data: UserData | null): void {
    const previousId = this.user.id;
    if (!data || !data.nick) {
      this.user = new ChatUser(`User${Math.floor(Math.random() * (99999 - 10000 + 1))}10000`);
      this.authenticated = false;
    } else {
      this.user = this.addUser(data)!;
      this.authenticated = true;
    }
    if (this.user.id !== previousId) this.settingsSync.pause();
    for (const cmd of commandAutocomplete(true)) this.autocomplete.remove(cmd);
    for (const cmd of commandAutocomplete(this.user.hasModPowers())) this.autocomplete.add(cmd);
    this.layout.root.classList.toggle('chat-mod', this.user.hasModPowers());
    this.layout.root.classList.toggle('chat-authenticated', this.authenticated);
    this.setDefaultPlaceholder();
    this.menus?.get('users')?.redraw();
  }

  setDefaultPlaceholder(): void {
    if (this.mutedTimer?.ticking && this.getActiveWindow() === this.mainWindow) return;
    this.input.setPlaceholder(
      this.authenticated ? `Write something ${this.user.displayName} ...` : 'Write something ...',
    );
  }

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------

  loadCachedSettings(): void {
    const cached = Store.read<[string, SettingValue][]>(SETTINGS_KEY);
    this.setSettings(new Map(Array.isArray(cached) ? cached : []), false);
  }

  setSettings(incoming: SettingsMap, apply = true): void {
    for (const key of SETTINGS_DEFAULTS.keys()) {
      const v = incoming.get(key);
      if (v !== undefined && v !== null) this.settings.set(key, v);
    }
    const oldVersion = incoming.has('schemaversion') ? parseInt(String(incoming.get('schemaversion')), 10) : -1;
    const newVersion = Number(SETTINGS_DEFAULTS.get('schemaversion'));
    if (oldVersion !== -1 && newVersion > oldVersion) {
      upgradeSettings(this.settings, oldVersion);
      this.settings.set('schemaversion', newVersion);
      this.cacheSettings();
    }
    this.taggedNicks = new Map(this.list<[string, string]>('taggednicks'));
    this.taggedNotes = new Map(this.list<[string, string]>('taggednotes'));
    this.ignoring = new Set(this.list<string>('ignorenicks').map((n) => String(n).toLowerCase()));
    this.favoriteEmotes = new Set(this.list<string>('favoriteemotes'));
    if (apply) this.applySettings(false);
  }

  // An extra window's settings live only in memory: the main window's are the saved ones.
  cacheSettings(): void {
    if (this.isExtraWindow) return;
    this.settingsSync.cache(this.settings);
  }

  saveSettings(): void {
    if (this.isExtraWindow) return;
    this.settingsSync.save(this.settings, this.authenticated ? this.user.id : null);
  }

  async loadSettings(): Promise<void> {
    const userId = this.user.id;
    // An extra window keeps the copy it started with (the main window reads the profile).
    if (userId === null || this.isExtraWindow) return;
    await this.settingsSync.load(
      userId,
      () => this.api.getSettings(),
      (data) => {
        const { settings, upload } = resolveSettings(
          new Map(data as [string, SettingValue][]),
          new Map(this.settings),
          {
            userId,
            syncedFor: Store.read(SYNCED_KEY),
            pending: Store.read<{ user?: number }>(PENDING_KEY)?.user === userId,
          },
        );
        if (!upload) Store.remove(PENDING_KEY);
        this.setSettings(settings);
        this.cacheSettings();
        Store.write(SYNCED_KEY, userId);
        this.getActiveWindow().update();
        this.settingsSync.resume(userId);
        if (upload) this.settingsSync.queue(this.settings, userId);
      },
    );
  }

  set(key: string, value: SettingValue, save = true): void {
    this.settings.set(key, value);
    this.applySettings(save);
  }

  applySettings(save = true): void {
    if (save) this.saveSettings();

    const ignores = [...this.ignoring].map(escapeRegex).filter(Boolean);
    this.ignoreRegex = ignores.length ? new RegExp(`\\b(?:${ignores.join('|')})\\b`, 'i') : null;

    const custom = this.list<string>('customhighlight').filter((a) => a !== '');
    this.settings.set('customhighlight', custom);
    const nicks = this.list<string>('highlightnicks').filter((a) => nickRegex.test(a));
    this.settings.set('highlightnicks', nicks);

    this.highlightSelf = this.user.displayName
      ? new RegExp(`\\b(?:${escapeRegex(this.user.displayName)})\\b`, 'i')
      : null;
    this.highlightCustom = null;
    if (custom.length) {
      try {
        this.highlightCustom = new RegExp(`\\b(?:${custom.join('|')})\\b`, 'i');
      } catch {
        this.highlightCustom = new RegExp(`\\b(?:${custom.map(escapeRegex).join('|')})\\b`, 'i');
      }
    }
    this.highlightNicks = nicks.length ? new RegExp(`\\b(?:${nicks.join('|')})\\b`, 'i') : null;

    const root = this.layout.root;
    for (const [key, value] of this.settings) {
      if (typeof value === 'boolean') root.classList.toggle(`pref-${key}`, value);
    }
    const fontscale = this.str('fontscale') || 'auto';
    // "Normal" (none) is the platform's default size, like Auto: Small must be smaller than it.
    document.body.classList.toggle('pref-fontscale', fontscale !== 'auto' && fontscale !== 'none');
    document.body.dataset.fontscale = fontscale;

    for (const win of this.windows.values()) {
      win.maxlines = this.num('maxlines');
      this.updateMessages(win);
    }
    this.input?.autocompleteVisibility();
    this.poll?.updateCollapsed();
  }

  // -------------------------------------------------------------------------
  // Messages
  // -------------------------------------------------------------------------

  status(text: string, win?: ChatWindow): SystemMessage {
    return this.addSystem('STATUS', text, win);
  }

  info(text: string, win?: ChatWindow): SystemMessage {
    return this.addSystem('INFO', text, win);
  }

  error(text: string, win?: ChatWindow): SystemMessage {
    return this.addSystem('ERROR', text, win);
  }

  command(text: string, timestamp?: number): SystemMessage {
    const m = new SystemMessage(text, timestamp ?? null, 'COMMAND');
    this.addMessage(m);
    return m;
  }

  private addSystem(type: MessageType, text: string, win?: ChatWindow, rich?: Node[]): SystemMessage {
    const m = new SystemMessage(text, null, type, rich ?? null);
    this.addMessage(m, win);
    return m;
  }

  /** A system line with safe inline links. */
  richError(parts: (string | { text: string; href: string })[]): void {
    const nodes = parts.map((p) =>
      typeof p === 'string'
        ? document.createTextNode(p)
        : h('a', { class: 'externallink', href: p.href, target: '_blank', rel: 'nofollow noopener' }, p.text),
    );
    this.addSystem(
      'ERROR',
      parts.map((p) => (typeof p === 'string' ? p : p.text)).join(''),
      this.getActiveWindow(),
      nodes,
    );
  }

  extractNicks(text: string): string[] {
    return [...new Set(this.removeLinks(text).match(nickMessageRegex) ?? [])];
  }

  removeLinks(text: string): string {
    const links = linkify.find(text);
    if (links.length === 0) return text;
    return links.reduceRight((acc, cur) => acc.slice(0, cur.start) + acc.slice(cur.end), text);
  }

  addMessage(message: ChatMessage, win: ChatWindow = this.mainWindow): void {
    if (win.containsMessage(message)) return;
    const last = win.lastmessage;
    if (last instanceof ComboMessage && last.emotecount > 1) last.completeCombo();

    if (['USER', 'SUBSCRIPTION', 'GIFTSUB', 'MASSGIFT', 'DONATION', 'BROADCAST', 'DEATH'].includes(message.type)) {
      message.slashme = message.message.substring(0, 4).toLowerCase() === '/me ' || message.type === 'DEATH';
      message.isown = !!message.user && message.user.username === this.user.username;
      message.mentioned = this.extractNicks(message.message).filter((a) => this.users.has(a.toLowerCase()));
      message.tag = message.user ? (this.taggedNicks.get(message.user.username) ?? null) : null;
      message.title = message.user ? (this.taggedNotes.get(message.user.username) ?? '') : '';
    }
    if (
      win === this.mainWindow &&
      message instanceof UserMessage &&
      message.isown &&
      !message.target &&
      this.isAllEcho(message.message)
    ) {
      message.allChats = true;
    }
    if (message.type === 'USER') {
      message.continued = win.isContinued(message);
      message.highlighted = this.shouldHighlight(message);
    }

    win.addMessage(this, message);

    if (
      !['UI', 'INFO', 'ERROR', 'STATUS'].includes(message.type) &&
      this.ignored(message.user?.username, message.message)
    ) {
      message.ignore();
    }
    if (message.spotlightKey === null && this.spotlights.has(message.md5)) {
      const s = this.spotlights.get(message.md5)!;
      message.setSpotlight(message.md5, String(s.spotlightedBy ?? ''));
    }

    this.input.trackMention(message);

    // Desktop notification for mentions/highlights while you're not looking at
    // the app (minimised, in the tray, or another window in front). Whether
    // it's shown is the app preference "Notify when mentioned" (main process).
    if (
      (!this.backlogLoading || this.missedLine) &&
      message.highlighted &&
      !message.ignored &&
      message.user &&
      this.isAway()
    ) {
      this.notify(
        'mention',
        `${message.user.displayName} mentioned you`,
        message.message,
        undefined,
        message.user.username,
        message.md5,
      );
      // In the background, the lines around it stay until its notification is opened.
      if (this.awaySince !== null) win.keep(message);
    }
    win.update();
  }

  shouldHighlight(message: ChatMessage): boolean {
    if (message.isown || !message.user) return false;
    const text = this.removeLinks(message.message);
    const self = !!this.highlightSelf && this.bool('highlight') && this.highlightSelf.test(text);
    const nick = !!this.highlightNicks && this.highlightNicks.test(message.user.username);
    const custom = !!this.highlightCustom && this.highlightCustom.test(`${message.user.username} ${message.message}`);
    return self || nick || custom;
  }

  ignored(username: string | undefined, text: string | null = null): boolean {
    if (!username || username === this.user.username) return false;
    const ignore = this.ignoring.has(username);
    if (!ignore && text !== null) {
      return (
        (this.bool('ignorementions') && !!this.ignoreRegex && this.ignoreRegex.test(text)) ||
        (this.bool('hidensfl') && nsflRegex.test(text)) ||
        (this.bool('hidensfw') && nsfwRegex.test(text))
      );
    }
    return ignore;
  }

  ignore(nick: string, ignore = true): void {
    const n = nick.toLowerCase();
    if (ignore && this.users.get(n)?.isBot()) return;
    if (ignore) this.ignoring.add(n);
    else this.ignoring.delete(n);
    this.settings.set('ignorenicks', [...this.ignoring]);
    this.applySettings();
  }

  censor(nick: string): void {
    const n = nick.toLowerCase();
    for (const m of this.mainWindow.messages) {
      if (m.user?.username === n) m.censor(this.showRemoved());
    }
    this.mainWindow.update();
  }

  /** Flairs arrived after messages were drawn: give their names the colour flair class. */
  private updateFlairColors(win: ChatWindow): void {
    for (const m of win.messages) {
      const el = m.el?.querySelector(':scope > .user');
      if (!m.user || !el) continue;
      const color = this.flairs.colorFlair(m.user);
      if (color && !el.classList.contains(color.name)) el.classList.add(color.name);
    }
  }

  /** Re-applies settings-driven state to every message of a window. */
  updateMessages(win: ChatWindow): void {
    win.messages.forEach((message, i) => {
      message.updateTimeFormat(this);
      if (!message.user || message.user.isSystem()) return;
      if (!['UI', 'INFO', 'ERROR', 'STATUS'].includes(message.type)) {
        message.ignore(this.ignored(message.user.username, message.message));
      }
      const username = message.user.username;
      if (!username) return;
      message.setOwnMessage(username === this.user.username);
      message.highlight(this.shouldHighlight(message));
      if (message.type === 'USER') {
        message.setContinued(win.isContinued(message, win.messages[i - 1] ?? null));
        message.setTag(this.taggedNicks.get(username));
      }
      message.setTagTitle(this.taggedNotes.get(username) ?? '');
      message.setWatching(this.user);
      if (message.moderated) message.censor(this.showRemoved());
    });
  }

  resolveMessage(nick: string, text: string, timestamp: number): boolean {
    if (this.user.username !== nick.toLowerCase()) return false;
    const index = this.unresolved.findIndex((m) => m.message === text);
    if (index === -1) return false;
    const [message] = this.unresolved.splice(index, 1);
    message!.publicChatLine = hasReportTime(timestamp);
    message!.el.classList.toggle('msg-public-report', message!.publicChatLine);
    message!.timestamp = toTime(timestamp);
    message!.generateHash();
    const time = message!.el.querySelector(':scope > time');
    if (time) time.replaceWith(message!.buildTime(this));
    return true;
  }

  isAway(): boolean {
    return document.hidden || !document.hasFocus();
  }

  /** Desktop notification, shown by the main process (it applies the app prefs). */
  notify(kind: 'mention' | 'whisper', title: string, body: string, nick?: string, from?: string, ref?: string): void {
    this.bridge.attention();
    const text = body.substring(0, 4).toLowerCase() === '/me ' ? body.substring(4) : body;
    // Lets the "only from people I've tagged" preferences filter (applied by the platform side).
    const tagged = !!from && this.taggedNicks.has(from.toLowerCase());
    this.bridge.notify({ kind, title, body: text, nick, tagged, ref });
  }

  /**
   * The platform reports that the app left the screen or came back (Android).
   * While away, the main chat stays bounded and isn't scrolled for every line.
   * Back after a while, it shows the latest messages, unless a notification
   * tap just took you to a mention.
   */
  setAppActive(active: boolean): void {
    const main = this.mainWindow;
    if (!active) {
      if (this.awaySince !== null) return;
      this.awaySince = Date.now();
      if (this.releaseKeptTimer !== null) clearTimeout(this.releaseKeptTimer);
      this.releaseKeptTimer = null;
      main.setAway(true);
      return;
    }
    if (this.awaySince === null) return;
    const awayFor = Date.now() - this.awaySince;
    this.awaySince = null;
    const lostPlace = main.setAway(false);
    const jumped = Date.now() - this.notificationJumpAt < NOTIFICATION_JUMP_MS;
    this.notificationJumpAt = 0; // it decided this return only
    if (!jumped && (lostPlace || awayFor >= LATEST_AFTER_AWAY_MS)) main.scrollBottom();
    this.releaseKeptTimer = setTimeout(() => {
      this.releaseKeptTimer = null;
      if (this.awaySince === null) main.releaseKept();
    }, RELEASE_KEPT_MS);
  }

  /** "Upload pasted images and videos" (app pref, desktop). */
  private pasteUploadOn = false;
  private uploadSite: UploadHost = uploadHost(DEFAULT_UPLOAD_HOST);

  private get uploadHostLabel(): string {
    return this.uploadSite.label;
  }

  /**
   * A paste into the message box: with "Upload pasted images and videos" on,
   * images and videos go to the upload site (its window opens and uploads them)
   * and the link comes back through insertUploadLinks. Anything else pastes as usual.
   */
  pasteUpload(e: ClipboardEvent): void {
    if (!this.pasteUploadOn) return;
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => isPasteUploadType(f.type));
    if (!files.length) return;
    e.preventDefault();
    this.uploadFiles(files, 'pasted');
  }

  /** Files dropped on the chat window (ui/drop-upload.ts): images and videos go to the upload site. */
  uploadDropped(dropped: File[]): void {
    const files = dropped.filter((f) => isPasteUploadType(f.type));
    if (!files.length) {
      this.info('Only images and videos can be dropped here. Use File › Upload a File… for other files.');
      return;
    }
    this.uploadFiles(files, 'dropped');
  }

  /** Pasted or dropped images and videos: to the upload site, whose link comes back through insertUploadLinks. */
  private uploadFiles(files: File[], how: 'pasted' | 'dropped'): void {
    const host = this.uploadSite;
    if (host.id === 'imgur') {
      const action = how === 'pasted' ? 'Pasting' : 'Dropping files';
      this.info(`${action} to upload works with femboy.beauty and Litterbox. ${IMGUR_MANUAL_UPLOAD}`);
      return;
    }
    const total = files.reduce((sum, f) => sum + f.size, 0);
    if (files.length > PASTE_UPLOAD_MAX_FILES || total > PASTE_UPLOAD_MAX_BYTES) {
      this.info(
        `That's too much to upload at once (at most ${PASTE_UPLOAD_MAX_FILES} files and ${PASTE_UPLOAD_MAX_BYTES / 1024 / 1024} MB). Use File › Upload a File… instead.`,
      );
      return;
    }
    void Promise.all(
      files.map(async (f) => ({ name: f.name, type: f.type, data: new Uint8Array(await f.arrayBuffer()) })),
    )
      .then((list) => {
        if (!this.pasteUploadOn || this.uploadSite !== host || !this.bridge.upload.paste(list)) return;
        const what =
          files.length === 1 ? (files[0].type.startsWith('video/') ? 'video' : 'image') : `${files.length} files`;
        this.info(
          `Uploading the ${how} ${what} to ${this.uploadHostLabel}. The link goes into your message when it’s done.`,
        );
      })
      .catch(() => this.info(`DGGr couldn’t read the ${how} file.`));
  }

  /** Links from the upload window: add them to the message being written. */
  insertUploadLinks(urls: string[]): void {
    const links = urls.filter((u) => safeHref(u)?.startsWith('https://'));
    if (!links.length) return;
    closeMenus(this);
    this.input.insertText(links.join(' '));
    this.input.focus();
  }

  /** Help › Feature Requests & Bug Reports: open a whisper to the maintainer (guests get the note). */
  openFeedback(): void {
    closeMenus(this);
    // The maintainer themself gets the note rather than a whisper to their own nick.
    if (this.authenticated && this.user.username !== FEEDBACK_NICK) {
      this.openConversation(FEEDBACK_NICK);
      this.input.focus();
      return;
    }
    this.windowToFront(MAIN);
    this.info(this.authenticated ? FEEDBACK_NOTE : `${FEEDBACK_NOTE} Log in to send whispers.`);
    this.mainWindow.scrollBottom();
  }

  /** Clicking a notification: show what it was about. */
  private onNotificationClick(kind: 'mention' | 'whisper', nick?: string, ref?: string): void {
    closeMenus(this);
    if (kind === 'whisper' && nick) {
      this.openConversation(nick);
      return;
    }
    this.windowToFront(MAIN);
    // A mention: show it with the lines around it, if it's still in the scrollback.
    const message = ref ? this.mainWindow.messages.find((m) => m.md5 === ref) : undefined;
    if (message?.el) {
      this.mainWindow.reveal(message);
      this.notificationJumpAt = Date.now();
      return;
    }
    this.mainWindow.scrollBottom();
    this.input.focus();
  }

  // -------------------------------------------------------------------------
  // Windows (main + whisper conversations)
  // -------------------------------------------------------------------------

  addWindow(name: string, win: ChatWindow): void {
    this.windows.set(name, win);
    this.layout.output.append(win.el);
    this.redrawWindowIndicators();
  }

  getWindow(name: string): ChatWindow | undefined {
    return this.windows.get(name);
  }

  getActiveWindow(): ChatWindow {
    for (const w of this.windows.values()) if (w.visible) return w;
    return this.mainWindow;
  }

  windowToFront(name: string): ChatWindow {
    const win = this.windows.get(name) ?? this.mainWindow;
    if (win !== this.getActiveWindow() || !win.visible) {
      for (const w of this.windows.values()) if (w !== win) w.hide();
      win.show();
      this.renderSendTarget();
      this.redrawWindowIndicators();
    }
    if (win === this.mainWindow && this.mutedTimer.ticking) this.mutedTimer.updatePlaceholder();
    else this.setDefaultPlaceholder();
    return win;
  }

  removeWindow(name: string): void {
    const win = this.windows.get(name);
    if (!win || win === this.mainWindow) return;
    const wasVisible = win.visible;
    this.windows.delete(name);
    win.destroy();
    const conv = this.whispers.get(name);
    if (conv) conv.open = false;
    if (wasVisible) {
      const keys = [...this.windows.keys()];
      this.windowToFront(keys[keys.length - 1] ?? MAIN);
    } else {
      this.redrawWindowIndicators();
    }
  }

  redrawWindowIndicators(): void {
    const tabs = this.layout.tabs;
    tabs.replaceChildren();
    if (this.windows.size > 1) {
      for (const w of this.windows.values()) {
        if (w.name === MAIN) {
          tabs.append(
            h(
              'button',
              {
                class: ['tab', 'win-main', w.visible && 'active'],
                type: 'button',
                title: 'destiny.gg chat',
                dataset: { name: MAIN },
              },
              'Chat',
            ),
          );
        } else {
          const conv = this.whispers.get(w.name);
          const unread = conv?.unread ?? 0;
          tabs.append(
            h(
              'span',
              {
                class: ['tab', `tag-${w.tag}`, w.visible && 'active', unread > 0 && 'unread'],
                title: w.label,
                dataset: { name: w.name },
              },
              h('span', { class: 'tab-label' }, unread > 0 ? `${w.label} (${unread})` : w.label),
              h('button', { class: 'tab-close', type: 'button', title: 'Close', dataset: { close: w.name } }, '×'),
            ),
          );
        }
      }
    }
    tabs.hidden = this.windows.size <= 1;
    this.updateUnreadBadge();
  }

  ensureConversation(nick: string): WhisperConversation {
    const n = nick.toLowerCase();
    let conv = this.whispers.get(n);
    if (!conv) {
      conv = {
        id: null,
        nick,
        username: n,
        unread: 0,
        open: false,
        lastMessage: '',
        timestamp: null,
        lastMessageFromMe: false,
      };
      this.whispers.set(n, conv);
    }
    return conv;
  }

  openConversation(nick: string): void {
    const n = nick.toLowerCase();
    if (n === this.user.username) return;
    const conv = this.ensureConversation(nick);
    closeMenus(this);
    if (!this.windows.has(n)) this.createConversation(conv);
    this.windowToFront(n);
    this.menus.get('whispers')?.redraw();
    this.input.focus();
  }

  private createConversation(conv: WhisperConversation): void {
    const user = this.users.get(conv.username) ?? new ChatUser(conv.nick);
    const win = new ChatWindow(
      conv.username,
      user.displayName,
      this.num('maxlines'),
      this.taggedNicks.get(conv.username),
      'whisper',
    );
    this.addWindow(conv.username, win);
    let first = true;
    win.on('show', () => {
      if (first) {
        first = false;
        this.info(`Messages between you and ${user.displayName}`, win);
        void this.api
          .inbox(user.displayName)
          .then((data) => {
            if ('error' in data) {
              this.error(data.error, win);
              return;
            }
            if (data.length > 0) {
              this.info(`Last message ${formatFull(toTime(data[0]!.timestamp))}.`, win);
              for (const e of [...data].reverse()) {
                const from = this.users.get(e.from.toLowerCase()) ?? new ChatUser(e.from);
                const m = new UserMessage(e.message, from, e.timestamp);
                m.historical = true;
                this.addMessage(m, win);
              }
            }
          })
          .catch(() => this.error('Failed to load messages :(', win));
      } else if (conv.unread > 0) {
        void this.api.inbox(conv.username).catch(() => this.error('Failed to mark messages as read :(', win));
      }
      if (conv.unread > 0) this.menus.get('whispers')?.decrementUnread(conv.unread);
      conv.unread = 0;
      conv.open = true;
      this.redrawWindowIndicators();
    });
    win.on('hide', () => {
      conv.open = false;
    });
  }

  recordSentWhisper(nick: string, text: string): void {
    const conv = this.ensureConversation(nick);
    conv.lastMessage = text;
    conv.timestamp = Date.now();
    conv.lastMessageFromMe = true;
    this.menus.get('whispers')?.bumpConversation(nick.toLowerCase());
  }

  totalUnread(): number {
    return this.menus?.get('whispers')?.unreadTotal ?? 0;
  }

  updateUnreadBadge(): void {
    const n = this.totalUnread();
    this.layout.setWhisperBadge(n);
    this.bridge.setUnread(n);
    const base = this.isExtraWindow ? 'DGGr (extra window)' : 'DGGr';
    document.title = n > 0 ? `(${n}) ${base}` : base;
  }

  // -------------------------------------------------------------------------
  // Server events
  // -------------------------------------------------------------------------

  private bindSource(): void {
    const s = this.source;
    s.on('CONNECTING', () => {
      if (this.quietConnection) return;
      this.status(`Connecting to ${this.config.wsUrl.replace(/^wss?:\/\//, '').split('/')[0]} ...`);
    });
    s.on('CLOSE', (retry) => {
      if (this.poll.isStarted()) this.poll.endPoll(null);
      this.layout.setConnected(false);
      // A deliberate close stays quiet; a failed reconnect (a retry is due) is news again.
      if (this.quietConnection && retry === 0 && s.isOnline()) return;
      this.quietConnection = false;
      this.error(
        retry > 0
          ? `Disconnected, retry in ${Math.round(retry / 1000)} seconds ...`
          : s.isOnline()
            ? 'Disconnected.'
            : 'Disconnected, waiting for the network ...',
      );
    });
    s.on('OPEN', () => this.layout.setConnected(true));
    s.on('DISPATCH', ({ data }) => this.onDispatch(data));

    const on = (event: string, fn: (data: never) => void) => s.handle(event, fn as (data: unknown) => void);
    on('PING', (data: unknown) => s.send('PONG', data));
    on('ME', (data: UserData | null) => this.onME(data));
    on('NAMES', (data: { users: UserData[]; connectioncount?: number }) => this.onNAMES(data));
    on('HISTORY', (data: string[]) => this.onHISTORY(data));
    on('PIN', (data: MsgData) => this.pinned.onPin(data));
    on('JOIN', (data: UserData) => this.onUSERSDELTA({ users: [data] }));
    on('QUIT', (data: UserData) => this.onUSERSDELTA({ removed: [data] }));
    on('USERSDELTA', (data: { users?: UserData[]; removed?: UserData[] }) => this.onUSERSDELTA(data));
    on('MSG', (data: MsgData) => this.onMSG(data));
    on('MUTE', (data: MsgData & { duration?: number }) => this.onMUTE(data));
    on('UNMUTE', (data: MsgData) => this.onUNMUTE(data));
    on('BAN', (data: MsgData) => this.onBAN(data));
    on('UNBAN', (data: MsgData) => this.onUNBAN(data));
    on('ERR', (data: Record<string, unknown>) => this.onERR(data));
    on('SUBONLY', (data: MsgData & { tier?: number }) => this.onSUBONLY(data));
    on('BROADCAST', (data: Record<string, unknown>) => this.addMessage(new EventMessage('BROADCAST', data)));
    on('RELOAD', () => this.onRELOAD());
    on('REFRESHCHATASSETS', (data: { cacheKey?: string }) => this.onREFRESHCHATASSETS(data));
    on('PRIVMSGSENT', () => this.mainWindow.visible && this.info('Your message has been sent.'));
    on('PRIVMSG', (data: MsgData & { messageid?: string | number }) => this.onPRIVMSG(data));
    on('POLLSTART', (data: Record<string, unknown>) => this.poll.startPoll(data));
    on('POLLSTOP', (data: Record<string, unknown>) => this.poll.endPoll(data));
    on('VOTECAST', (data: { vote: number; quantity: number }) => this.poll.castVote(data));
    on('VOTECOUNTED', (data: { vote: number }) => this.poll.markVote(Number(data.vote)));
    for (const type of [
      'SUBSCRIPTION',
      'GIFTSUB',
      'MASSGIFT',
      'DONATION',
      'XPOST',
      'VESTABOARD_LEAD',
      'VESTABOARD_HOURLY',
      'VESTABOARD_RESET',
    ] as const) {
      on(type, (data: Record<string, unknown>) => this.onPaidEvent(type, data));
    }
    on('UPDATEUSER', (data: UserData) => this.onUPDATEUSER(data));
    on('ADDPHRASE', (data: MsgData) => this.command(`Phrase "${data.data}" added.`, data.timestamp));
    on('REMOVEPHRASE', (data: MsgData) => this.command(`Phrase "${data.data}" removed.`, data.timestamp));
    on('DEATH', (data: MsgData & { duration?: number }) => this.onDEATH(data));
    on('PAIDEVENTS', (lines: string[]) => this.eventBar.replaceFromLines(Array.isArray(lines) ? lines : []));
    on('SPOTLIGHT', (data: Record<string, unknown>) => this.onSPOTLIGHT(data));
    on('UNSPOTLIGHT', (data: { key?: string }) => data?.key && this.removeSpotlight(String(data.key)));
    on('SPOTLIGHTS', (data: Record<string, unknown>[] | null) => this.onSPOTLIGHTS(data ?? []));
  }

  private onDispatch(data: unknown): void {
    if (!isObject(data)) return;
    const found: ChatUser[] = [];
    if (Array.isArray(data.users)) {
      for (const d of data.users) {
        const u = this.addUser(d as UserData);
        if (u) found.push(u);
      }
    }
    if (isObject(data.user)) {
      const u = this.addUser(data.user as unknown as UserData);
      if (u) found.push(u);
    } else if (typeof data.nick === 'string') {
      const u = this.addUser(data as unknown as UserData);
      if (u) found.push(u);
    }
    if (isObject(data.recipient)) {
      const u = this.addUser(data.recipient as unknown as UserData);
      if (u) found.push(u);
    }
    const now = Date.now();
    for (const u of found) {
      if (!this.ignored(u.username)) this.autocomplete.add(u.displayName, false, now);
    }
  }

  private onME(data: UserData | null): void {
    this.setUser(isObject(data) ? data : null);
    const pre = Store.read<string>('chat.preLoginText');
    if (pre !== null) {
      this.input.setValue(String(pre));
      Store.remove('chat.preLoginText');
    }
    // Extra windows read the shared cache at startup and keep their own edits across reconnects.
    if (!this.isExtraWindow) this.loadCachedSettings();
    this.applySettings(false);
    if (this.authenticated) {
      void this.loadSettings();
      void this.api
        .unreadCount()
        .then((n) => this.menus.get('whispers')?.seedUnread(n))
        .catch(() => {});
      this.menus.get('whispers')?.invalidate();
      this.refreshEmoteAutocomplete();
    } else {
      this.refreshEmoteAutocomplete();
      void this.warnIfSavedLoginRejected();
    }
  }

  private warnedSavedLogin = false;

  /**
   * Connected as a guest although a login is saved: it expired or was
   * revoked. Say so once per launch instead of silently staying a guest.
   */
  private async warnIfSavedLoginRejected(): Promise<void> {
    if (this.warnedSavedLogin) return;
    let saved: 'key' | 'session' | null = null;
    try {
      saved = await this.bridge.auth.savedLogin();
    } catch {
      return;
    }
    if (!saved || this.authenticated || this.warnedSavedLogin) return;
    this.warnedSavedLogin = true;
    this.error(
      saved === 'key'
        ? "Your saved login key wasn't accepted (it may have been deleted on destiny.gg). You're connected as a guest: log in again."
        : "Your saved destiny.gg login has expired. You're connected as a guest: log in again.",
    );
    this.layout.showLogin();
  }

  private onNAMES(data: { users: UserData[]; connectioncount?: number }): void {
    const list = Array.isArray(data?.users) ? data.users : [];
    const present = new Set(list.map((u) => String(u.nick).toLowerCase()));
    for (const [n, user] of this.users) {
      if (!present.has(n) && n !== this.user.username) {
        this.users.delete(n);
        this.autocomplete.remove(user.displayName, true);
      }
    }
    this.menus.get('users')?.setAll(list);
    const quiet = this.quietConnection;
    this.quietConnection = false;
    if (!quiet)
      this.status(
        `Connected as ${this.authenticated ? this.user.displayName : 'Guest'}. Serving ${data?.connectioncount || 0} connections and ${list.length} users.`,
      );
    if (this.showMotd) {
      this.cmdHINT([String(Math.floor(Math.random() * HINTS.length) + 1)]);
      this.showMotd = false;
    }
  }

  private onHISTORY(lines: string[]): void {
    if (!Array.isArray(lines) || lines.length === 0) return;
    this.backlogLoading = true;
    this.missedAfter = this.lastSeenAt;
    try {
      for (const line of lines) if (typeof line === 'string') this.source.dispatchRaw(line);
    } finally {
      this.backlogLoading = false;
      this.missedAfter = null;
    }
    // Unlike the website, replay after reconnect keeps a reader's scroll position.
    this.mainWindow.update();
  }

  private onUSERSDELTA(data: { users?: UserData[]; removed?: UserData[] }): void {
    const joined = data?.users ?? [];
    const removed = data?.removed ?? [];
    // DISPATCH already cached the joiners, including anyone who rejoined in this batch.
    const rejoined = new Set(joined.map((u) => String(u?.nick ?? '').toLowerCase()));
    for (const departure of removed) {
      const n = String(departure?.nick ?? '').toLowerCase();
      if (!n || n === this.user.username || rejoined.has(n)) continue;
      const user = this.users.get(n);
      if (user) {
        this.users.delete(n);
        this.autocomplete.remove(user.displayName, true);
      }
    }
    this.menus.get('users')?.applyDelta(joined, removed);
  }

  private onMSG(data: MsgData): void {
    if (!data || typeof data.nick !== 'string') return;
    const text = String(data.data ?? '');
    const textOnly = removeSlashCommand(text);
    const user = this.users.get(data.nick.toLowerCase()) ?? new ChatUser(data);
    const win = this.mainWindow;
    const message = new UserMessage(text, user, data.timestamp);
    message.publicChatLine = hasReportTime(data.timestamp);
    if (win.containsMessage(message)) return;
    // DGGr deviation: a history replay after a reconnect can bring mentions that
    // arrived while the connection was down. Those were never seen, so they may
    // notify; the official client never notifies for history.
    const at = message.timestamp.valueOf();
    this.missedLine = this.backlogLoading && this.missedAfter !== null && at > this.missedAfter;
    if (Number.isFinite(at)) this.lastSeenAt = Math.max(this.lastSeenAt ?? at, at);
    try {
      this.addMSG(data, message, user, text, textOnly);
    } finally {
      this.missedLine = false;
    }
  }

  private addMSG(data: MsgData, message: UserMessage, user: ChatUser, text: string, textOnly: string): void {
    const win = this.mainWindow;
    const last = win.lastmessage;
    const isCombo =
      this.emotes.canUserUseEmote(user, textOnly) &&
      !!last &&
      last.type !== 'UI' &&
      removeSlashCommand(last.message) === textOnly;

    if (isCombo && last instanceof ComboMessage && !last.complete) {
      last.add(message);
      if (user.watching && this.user.equalWatching(user.watching)) last.el.classList.add('watching-same');
      win.update();
      return;
    }
    if (isCombo && last instanceof UserMessage && last.type === 'USER' && !last.target) {
      win.removeLastMessage();
      const combo = new ComboMessage(textOnly, last.timestamp, [last, message]);
      this.addMessage(combo);
      if (user.watching && this.user.equalWatching(user.watching)) combo.el.classList.add('watching-same');
      return;
    }
    if (!this.resolveMessage(data.nick, text, data.timestamp)) this.addMessage(message);
  }

  private onMUTE(data: MsgData & { duration?: number }): void {
    const target = String(data.data ?? '');
    if (this.user.username === target.toLowerCase()) {
      this.command(`You have been muted by ${data.nick}.`, data.timestamp);
      this.mutedTimer.startFromEvent(data);
    } else {
      this.command(`${target} muted by ${data.nick}.`, data.timestamp);
    }
    this.censor(target);
  }

  private onUNMUTE(data: MsgData): void {
    const target = String(data.data ?? '');
    const by = new ChatUser(data).isSystem() ? '' : ` by ${data.nick}`;
    if (this.user.username === target.toLowerCase()) {
      this.command(`You have been unmuted${by}.`, data.timestamp);
      this.mutedTimer.stop();
    } else {
      this.command(by ? `${target} unmuted${by}.` : `${target} has been unmuted.`, data.timestamp);
    }
  }

  private onBAN(data: MsgData): void {
    const target = String(data.data ?? '');
    if (this.user.username === target.toLowerCase()) {
      this.command(`You have been banned by ${data.nick}. Check your profile for more information.`, data.timestamp);
      void this.cmdBANINFO();
    } else {
      this.command(`${target} banned by ${data.nick}.`, data.timestamp);
    }
    this.censor(target);
  }

  private onUNBAN(data: MsgData): void {
    const target = String(data.data ?? '');
    if (this.user.username === target.toLowerCase()) {
      this.command(`You have been unbanned by ${data.nick}.`, data.timestamp);
      this.mutedTimer.stop();
    } else {
      this.command(`${target} unbanned by ${data.nick}.`, data.timestamp);
    }
  }

  private onERR(data: Record<string, unknown>): void {
    const desc = String(data?.description ?? 'unknown');
    if (desc === 'toomanyconnections' || desc === 'banned') this.source.retryOnDisconnect = false;
    if (MESSAGE_REJECTED_ERRORS.has(desc)) this.unresolved.shift()?.setFailed();
    const origin = this.config.dggOrigin;
    switch (desc) {
      case 'banned': {
        const parts: (string | { text: string; href: string })[] = [
          'You have been banned! Check your ',
          { text: 'profile', href: `${origin}/profile` },
          ' for more information. ',
          { text: 'Subscribing', href: `${origin}/subscribe` },
          ' or ',
          { text: 'donating', href: `${origin}/donate` },
          ' removes non-permanent bans.',
        ];
        if (this.config.banAppealUrl)
          parts.push(' Visit ', { text: 'this page', href: this.config.banAppealUrl }, ' to appeal.');
        this.richError(parts);
        break;
      }
      case 'muted':
        this.mutedTimer.start(Number(data.muteTimeLeft) || 0);
        this.richError([
          `You are temporarily muted! You can chat again ${this.mutedTimer.readable()}. `,
          { text: 'Subscribe', href: `${origin}/subscribe` },
          ', or ',
          { text: 'donate', href: `${origin}/donate` },
          ', to remove the mute immediately.',
        ]);
        break;
      case 'submode': {
        const tier = Number(data.tier) || 1;
        this.error(
          `The channel is currently in subscriber only mode${tier > 1 ? ` (Tier ${tier}+)` : ''}`,
          this.getActiveWindow(),
        );
        break;
      }
      case 'bannedphrase':
        this.error(
          `Your message was blocked because it contained this banned phrase: "${String(data.filtered ?? '')}".`,
          this.getActiveWindow(),
        );
        break;
      default:
        this.error(ERROR_STRINGS[desc] ?? desc, this.getActiveWindow());
    }
  }

  private onSUBONLY(data: MsgData & { tier?: number }): void {
    const isOn = data.data === 'on';
    this.subonly = isOn ? Number(data.tier) || 1 : 0;
    const tierText = this.subonly > 1 ? ` (Tier ${this.subonly}+)` : '';
    this.command(
      `Subscriber only mode${tierText} ${isOn ? 'enabled' : 'disabled'}${data.nick ? ` by ${data.nick}` : ''}.`,
      data.timestamp,
    );
    const blocked = this.subonly > 0 && !this.user.isPrivileged() && this.user.subTier < this.subonly;
    this.layout.setSubOnly(
      blocked,
      this.subonly > 1 ? `Subscriber only mode (Tier ${this.subonly}+)` : 'Subscriber only mode',
    );
  }

  private onRELOAD(): void {
    const delay = Math.floor(Math.random() * 30000) + 4000;
    this.addMessage(
      new EventMessage('BROADCAST', {
        data: `Reload incoming in ${Math.round(delay / 1000)} seconds...`,
        user: { nick: 'System', id: -1 },
      }),
    );
    setTimeout(() => window.location.reload(), delay);
  }

  private async onREFRESHCHATASSETS(data: { cacheKey?: string }): Promise<void> {
    if (!data?.cacheKey || data.cacheKey === this.config.cacheKey) return;
    this.config.cacheKey = String(data.cacheKey).replace(/[^\w.-]/g, '');
    await this.loadEmotesAndFlairs();
  }

  private onPaidEvent(type: MessageType, data: Record<string, unknown>): void {
    this.addMessage(new EventMessage(type, data));
    if (!this.backlogLoading) this.eventBar.add(type, data);
  }

  private onPRIVMSG(data: MsgData & { messageid?: string | number }): void {
    const n = String(data.nick ?? '').toLowerCase();
    if (!n || this.ignored(n, data.data)) return;
    const conv = this.ensureConversation(data.nick);
    conv.nick = data.nick;
    conv.lastMessage = data.data;
    conv.timestamp = data.timestamp;
    conv.lastMessageFromMe = false;
    const user = this.users.get(n) ?? new ChatUser(data.nick);
    const messageId = data.messageid ?? null;
    if (this.bool('showhispersinchat')) {
      const m = new UserMessage(data.data, user, data.timestamp);
      m.id = messageId;
      m.target = this.user.username;
      this.addMessage(m);
    }
    if (this.isAway()) this.notify('whisper', `${data.nick} whispered`, data.data, data.nick, data.nick);
    const win = this.getWindow(n);
    if (win) {
      const m = new UserMessage(data.data, user, data.timestamp);
      m.historical = true;
      this.addMessage(m, win);
    }
    if (win && win === this.getActiveWindow()) {
      if (messageId !== null) void this.api.markMessageOpen(messageId).catch(() => {});
    } else {
      conv.unread += 1;
      this.menus.get('whispers')?.incrementUnread(1);
      this.bridge.attention();
    }
    this.replyUsername = user.displayName;
    this.menus.get('whispers')?.bumpConversation(n);
    this.redrawWindowIndicators();
  }

  private onUPDATEUSER(data: UserData): void {
    if (this.user.id !== null && this.user.id === data?.id) {
      this.setUser(data);
      for (const w of this.windows.values()) this.updateMessages(w);
      this.refreshEmoteAutocomplete();
    } else {
      this.menus.get('users')?.updateUser(data);
    }
  }

  private onDEATH(data: MsgData & { duration?: number }): void {
    const n = String(data.nick ?? '').toLowerCase();
    const user = this.users.get(n) ?? new ChatUser(data.nick);
    if (this.user.username === n) this.mutedTimer.startFromEvent(data);
    this.censor(data.nick);
    this.addMessage(new DeathMessage(String(data.data ?? ''), user, data.timestamp));
  }

  private onSPOTLIGHT(data: Record<string, unknown>): void {
    this.applySpotlight(data);
    if (!this.backlogLoading) this.eventBar.add('SPOTLIGHT', data);
  }

  private onSPOTLIGHTS(list: Record<string, unknown>[]): void {
    const active = new Set(list.map((d) => String(d.key)));
    for (const key of [...this.spotlights.keys()]) if (!active.has(key)) this.removeSpotlight(key);
    for (const d of list) this.applySpotlight(d);
  }

  private applySpotlight(data: Record<string, unknown>): void {
    const key = String(data.key ?? '');
    if (!key) return;
    this.spotlights.set(key, data);
    this.mainWindow.messages.find((m) => m.md5 === key)?.setSpotlight(key, String(data.spotlightedBy ?? ''));
  }

  removeSpotlight(key: string): void {
    this.spotlights.delete(key);
    this.mainWindow.messages.find((m) => m.md5 === key)?.setSpotlight(null);
  }

  // -------------------------------------------------------------------------
  // Sending & commands
  // -------------------------------------------------------------------------

  /** Handles what the user typed. Returns true when the input should clear. */
  send(raw: string): boolean {
    if (raw === '') return false;
    const win = this.getActiveWindow();
    const slash = getSlashCommand(raw);
    const isMe = slash === 'ME';
    const textOnly = removeSlashCommand(raw);

    // Power-user chats: a line for Kick or YouTube (or "All") goes there through the main process.
    // Commands, whispers, private windows and poll votes stay destiny.gg-only.
    const target = this.sendTarget();
    // Only the entire draft can be a ballot. The web client strips /me before checking but sends the unstripped draft.
    const vote = this.poll.isStarted() && this.poll.isVoteFormat(raw);
    if (target !== 'dgg') {
      if (slash && !isMe) {
        if (
          (target === 'kick' && isKickModerationCommand(slash)) ||
          (__DGGR_YOUTUBE_CHAT__ && target === 'youtube' && isYouTubeModerationCommand(slash))
        ) {
          void this.moderate(target, raw);
          this.input.history.add(raw);
          return true;
        }
        if (target !== 'all') {
          const key = this.externalChats.shortcuts.nextChat;
          const how = key
            ? `Press ${shortcutLabel(key)} to switch to destiny.gg.`
            : 'Switch the send target to destiny.gg.';
          const theirs = __DGGR_YOUTUBE_CHAT__ && target === 'youtube' ? YOUTUBE_MODERATION_HELP : KICK_MODERATION_HELP;
          this.error(`Commands only work in destiny.gg chat. ${how} ${theirs}`);
          return false;
        }
        // "All": the command goes to destiny.gg only, below.
      } else if (!vote) {
        const text = isMe ? textOnly : raw;
        if (target !== 'all') {
          void this.sendExternal([target], text);
          this.input.history.add(raw);
          return true;
        }
        if (!this.authenticated || !this.source.isConnected()) {
          void this.sendExternal(this.sendableExternal(), text, 'first');
          this.input.history.add(raw);
          this.error('Not sent to destiny.gg: you’re not logged in or not connected there.');
          return true;
        }
        // "All": destiny.gg too, below; its line stands for all of them.
        this.allSends.push({ text: raw, until: Date.now() + 30_000 });
        void this.sendExternal(this.sendableExternal(), text, 'dgg');
      }
    }

    if (slash && !isMe) {
      this.input.history.add(raw);
      this.input.setValue('');
      if (win !== this.mainWindow && slash !== 'EXIT') {
        this.error('No commands in private windows. Try /exit', win);
        return true;
      }
      const argsString = raw.substring(slash.length + 1) || '';
      const parts = argsString.match(/([^ ]+)/g) ?? [];
      if (!this.runCommand(slash, parts, argsString)) this.error('Unknown command. Try /help', win);
      // Already cleared above; commands like /reply may have refilled it.
      return false;
    }
    if (!this.authenticated) {
      Store.write('chat.preLoginText', raw);
      this.layout.showLogin();
      return false;
    }
    if (!this.source.isConnected()) {
      this.error(ERROR_STRINGS.notconnected!, win);
      return false;
    }
    if (win !== this.mainWindow) {
      const m = new UserMessage(raw, this.user);
      this.addMessage(m, win);
      this.source.send('PRIVMSG', { nick: win.name, data: raw });
      this.recordSentWhisper(win.name, raw);
      this.input.history.add(raw);
      return true;
    }
    if (vote) {
      if (this.poll.canVote()) {
        this.info('Your vote has been cast!');
        this.source.send('CASTVOTE', { vote: raw });
      } else {
        this.error('You have already voted!');
      }
      return true;
    }
    if (this.emotes.has(textOnly)) {
      this.source.send('MSG', { data: raw });
      this.input.history.add(raw);
      return true;
    }
    const message = new UserMessage(raw, this.user);
    this.addMessage(message);
    this.unresolved.unshift(message);
    this.source.send('MSG', { data: raw });
    this.input.history.add(raw);
    return true;
  }

  private runCommand(name: string, parts: string[], argsString: string): boolean {
    const c = this;
    const table: Record<string, () => void> = {
      HINT: () => c.cmdHINT(parts),
      EMOTES: () => c.info(`Available emotes: ${c.emotes.prefixes.join(', ')}.`),
      HELP: () => {
        c.info(userHelp());
        if (c.user.hasModPowers()) c.info(adminHelp());
        // Deviation: the official client has no feedback line (docs/PROTOCOL.md).
        c.info(FEEDBACK_NOTE);
      },
      IGNORE: () => c.cmdIGNORE(parts),
      UNIGNORE: () => c.cmdUNIGNORE(parts),
      UNIGNOREALL: () => c.cmdUNIGNOREALL(parts),
      MUTE: () => c.cmdMUTE(parts),
      BAN: () => c.cmdBAN(parts, 'BAN'),
      IPBAN: () => c.cmdBAN(parts, 'IPBAN'),
      UNMUTE: () => c.cmdUNBAN(parts, 'UNMUTE'),
      UNBAN: () => c.cmdUNBAN(parts, 'UNBAN'),
      SUBONLY: () => c.cmdSUBONLY(parts),
      MAXLINES: () => c.cmdMAXLINES(parts),
      HIGHLIGHT: () => c.cmdHIGHLIGHT(parts, 'HIGHLIGHT'),
      UNHIGHLIGHT: () => c.cmdHIGHLIGHT(parts, 'UNHIGHLIGHT'),
      TIMESTAMPFORMAT: () => c.cmdTIMESTAMPFORMAT(parts),
      BROADCAST: () => c.source.send('BROADCAST', { data: parts.join(' ') }),
      RELOADUSERS: () => c.source.send('RELOADUSERS', {}),
      TAG: () => c.cmdTAG(parts),
      UNTAG: () => c.cmdUNTAG(parts),
      UNTAGALL: () => c.cmdUNTAGALL(parts),
      EMBED: () => c.cmdEMBED(parts),
      E: () => c.cmdEMBED(parts),
      POSTEMBED: () => c.cmdPOSTEMBED(parts),
      PE: () => c.cmdPOSTEMBED(parts),
      BANINFO: () => void c.cmdBANINFO(),
      OPEN: () => c.cmdOPEN(parts),
      O: () => c.cmdOPEN(parts),
      EXIT: () => c.cmdEXIT(),
      R: () => c.cmdREPLY(),
      REPLY: () => c.cmdREPLY(),
      MENTIONS: () => void c.cmdMENTIONS(parts),
      M: () => void c.cmdMENTIONS(parts),
      STALK: () => void c.cmdSTALK(parts),
      S: () => void c.cmdSTALK(parts),
      SHOWPOLL: () => c.cmdSHOWPOLL(),
      SHOWVOTE: () => c.cmdSHOWPOLL(),
      V: () => c.cmdPOLL(parts, 'POLL'),
      POLL: () => c.cmdPOLL(parts, 'POLL'),
      VOTE: () => c.cmdPOLL(parts, 'POLL'),
      POLLSTOP: () => c.cmdPOLLSTOP(),
      VOTESTOP: () => c.cmdPOLLSTOP(),
      VS: () => c.cmdPOLLSTOP(),
      PIN: () => c.cmdPIN(parts),
      MOTD: () => c.cmdPIN(parts),
      UNPIN: () => c.cmdUNPIN(),
      UNMOTD: () => c.cmdUNPIN(),
      HOST: () => void c.cmdHOST(argsString),
      UNHOST: () => void c.cmdUNHOST(),
      DIE: () => c.source.send('DIE', { data: '' }),
      SUICIDE: () => c.source.send('DIE', { data: '' }),
      BITLY: () => c.source.send('DIE', { data: '' }),
    };
    for (const alias of ['MESSAGE', 'MSG', 'WHISPER', 'W', 'TELL', 'T', 'NOTIFY'])
      table[alias] = () => c.cmdWHISPER(parts);
    for (const alias of ['ADDPHRASE', 'ADDBAN', 'ADDMUTE']) table[alias] = () => c.cmdADDPHRASE(parts);
    for (const alias of [
      'REMOVEPHRASE',
      'REMOVEBAN',
      'REMOVEMUTE',
      'DELETEPHRASE',
      'DELETEBAN',
      'DELETEMUTE',
      'DPHRASE',
      'DBAN',
      'DMUTE',
    ]) {
      table[alias] = () => c.cmdREMOVEPHRASE(parts);
    }
    const fn = table[name];
    if (!fn) return false;
    fn();
    return true;
  }

  cmdHINT(parts: string[]): void {
    const i = parts[0] ? parseInt(parts[0], 10) - 1 : -1;
    if (i >= 0 && i < HINTS.length) {
      this.info(HINTS[i]!);
      return;
    }
    this.hintIndex = this.hintIndex >= HINTS.length - 1 ? 0 : this.hintIndex + 1;
    this.info(HINTS[this.hintIndex]!);
  }

  private validNicks(parts: string[], usage: string): string[] | null {
    const valid: string[] = [];
    for (const nick of parts) {
      if (!nickRegex.test(nick)) {
        this.info(`${nick} is not a valid nick - ${usage}.`);
        return null;
      }
      valid.push(nick);
    }
    return valid;
  }

  cmdIGNORE(parts: string[]): void {
    if (!parts[0]) {
      this.info(
        this.ignoring.size
          ? `Ignoring the following people: ${[...this.ignoring].join(', ')}.`
          : 'Your ignore list is empty.',
      );
      return;
    }
    if (parts.some((u) => u.toLowerCase() === this.user.username)) {
      this.info("You can't add yourself to your ignore list.");
      return;
    }
    const valid = this.validNicks(parts, '/ignore <nick> OR /ignore <nick_1> <nick_2> ... <nick_n>');
    if (!valid) return;
    const added: string[] = [];
    for (const nick of valid) {
      const user = this.users.get(nick.toLowerCase());
      if (user?.isBot()) {
        this.info(`You cannot ignore ${nick} because they are a bot.`);
        continue;
      }
      this.ignore(nick, true);
      if (user) this.autocomplete.remove(user.displayName, true);
      added.push(nick);
    }
    if (added.length === 0) return;
    this.status(
      added.length === 1
        ? `Ignoring ${added[0]}`
        : `Added the following people to your ignore list: ${added.join(', ')}`,
    );
  }

  cmdUNIGNORE(parts: string[]): void {
    if (parts.length === 0) {
      this.error('Invalid nick - /unignore <nick> OR /unignore <nick_1> <nick_2> ... <nick_n>');
      return;
    }
    const valid = this.validNicks(parts, '/unignore <nick> OR /unignore <nick_1> <nick_2> ... <nick_n>');
    if (!valid) return;
    for (const nick of valid) {
      this.ignore(nick, false);
      const user = this.users.get(nick.toLowerCase());
      if (user) this.autocomplete.add(user.displayName, false, Date.now());
    }
    this.status(`${valid.join(', ')} ${parts.length === 1 ? 'has' : 'have'} been removed from your ignore list`);
  }

  cmdUNIGNOREALL(parts: string[]): void {
    const c = (parts[0] ?? '').toLowerCase();
    if (c !== 'yes' && c !== 'y') {
      this.error('This command requires confirmation - /unignoreall yes OR /unignoreall y');
      return;
    }
    this.ignoring.clear();
    this.settings.set('ignorenicks', []);
    this.applySettings();
    this.status('Your ignore list has been cleared.');
  }

  cmdMUTE(parts: string[]): void {
    if (parts.length === 0) {
      this.info('Usage: /mute <nick> [<time>].');
    } else if (!nickRegex.test(parts[0]!)) {
      this.info('Invalid nick - /mute <nick> [<time>].');
    } else {
      const duration = parts[1] ? parseTimeInterval(parts[1]) : NaN;
      this.source.send('MUTE', duration > 0 ? { data: parts[0], duration } : { data: parts[0] });
    }
  }

  cmdBAN(parts: string[], command: 'BAN' | 'IPBAN'): void {
    if (parts.length < 3) {
      this.info(`Usage: /${command} <nick> <time> <reason> (time can be 'permanent').`);
      return;
    }
    if (!nickRegex.test(parts[0]!)) {
      this.info('Invalid nick.');
      return;
    }
    const payload: Record<string, unknown> = { nick: parts[0], reason: parts.slice(2).join(' ') };
    if (/^perm/i.test(parts[1]!)) {
      payload.ispermanent = true;
    } else {
      const duration = parseTimeInterval(parts[1]!);
      if (!(duration > 0)) {
        this.error(`Invalid duration - /${command.toLowerCase()} <nick> <time> <reason>`);
        return;
      }
      payload.duration = duration;
    }
    payload.banip = command === 'IPBAN';
    this.source.send('BAN', payload);
  }

  cmdUNBAN(parts: string[], command: 'UNBAN' | 'UNMUTE'): void {
    if (parts.length === 0) this.info(`Usage: /${command} <nick>.`);
    else if (!nickRegex.test(parts[0]!)) this.info('Invalid nick.');
    else this.source.send(command, { data: parts[0] });
  }

  cmdSUBONLY(parts: string[]): void {
    const arg = parts[0] ?? '';
    if (/^off$/i.test(arg)) this.source.send('SUBONLY', { data: 'off' });
    else if (/^on$/i.test(arg)) this.source.send('SUBONLY', { data: 'on', tier: 1 });
    else if (/^[1-5]$/.test(arg)) this.source.send('SUBONLY', { data: 'on', tier: parseInt(arg, 10) });
    else this.error('Invalid argument - /subonly on | off | <tier 1-5>');
  }

  cmdMAXLINES(parts: string[]): void {
    if (parts.length === 0) {
      this.info(`Maximum lines stored: ${this.num('maxlines')}.`);
      return;
    }
    const n = Math.abs(parseInt(parts[0]!, 10));
    if (!n) {
      this.info('Invalid argument - /MAXLINES is expecting a number.');
      return;
    }
    this.set('maxlines', n);
    this.info(`Set maximum lines to ${n}.`);
  }

  cmdHIGHLIGHT(parts: string[], command: 'HIGHLIGHT' | 'UNHIGHLIGHT'): void {
    const highlights = this.list<string>('highlightnicks');
    if (parts.length === 0) {
      this.info(highlights.length ? `Currently highlighted users: ${highlights.join(',')}.` : 'No highlighted users.');
      return;
    }
    if (!nickRegex.test(parts[0]!)) {
      this.error(`Invalid nick - /${command} nick`);
      return;
    }
    const nick = parts[0]!.toLowerCase();
    const i = highlights.indexOf(nick);
    if (command === 'UNHIGHLIGHT') {
      if (i !== -1) highlights.splice(i, 1);
    } else if (i === -1) {
      highlights.push(nick);
    }
    this.info(command === 'HIGHLIGHT' ? `Highlighting ${nick}.` : `No longer highlighting ${nick}.`);
    this.set('highlightnicks', highlights);
  }

  cmdTIMESTAMPFORMAT(parts: string[]): void {
    if (parts.length === 0) {
      this.info(
        `Current format: ${this.str('timestampformat')} (the default is 'HH:mm', for more info: https://day.js.org/docs/en/display/format)`,
      );
      return;
    }
    const format = parts.join(' ');
    if (!isValidTimestampFormat(format)) {
      this.error('Invalid format, see: https://day.js.org/docs/en/display/format');
      return;
    }
    this.set('timestampformat', format);
    this.info(`New format: ${format}.`);
  }

  cmdWHISPER(parts: string[]): void {
    if (!parts[0] || !nickRegex.test(parts[0])) {
      this.error('Invalid nick - /msg nick message');
    } else if (parts[0].toLowerCase() === this.user.username) {
      this.error('Cannot send a message to yourself');
    } else {
      const data = parts.slice(1).join(' ');
      this.replyUsername = parts[0];
      this.source.send('PRIVMSG', { nick: parts[0], data });
      this.recordSentWhisper(parts[0], data);
    }
  }

  private tagList(): string {
    let tags = 'Tagged nicks\n\n';
    this.taggedNicks.forEach((color, nick) => {
      tags += `    ${nick} (${color}) ${this.taggedNotes.get(nick) ?? ''}\n`;
    });
    return `${tags}\n`;
  }

  private saveTags(): void {
    this.settings.set('taggednicks', [...this.taggedNicks]);
    this.settings.set('taggednotes', [...this.taggedNotes]);
    this.applySettings();
  }

  cmdTAG(parts: string[]): void {
    const usage = `Usage. /tag <nick> [<color>, <note>]\n(Available colors: ${TAG_COLORS.join(', ')})`;
    if (parts.length === 0) {
      this.info(this.taggedNicks.size ? this.tagList() : 'No tagged nicks.');
      this.info(usage);
      return;
    }
    if (!nickRegex.test(parts[0]!)) {
      this.error('Invalid nick - /tag <nick> [<color>, <note>]');
      return;
    }
    const n = parts[0]!.toLowerCase();
    if (n === this.user.username) {
      this.error('Cannot tag yourself');
      return;
    }
    if (!this.users.has(n)) {
      this.error('User must be present in chat to tag.');
      return;
    }
    if (this.taggedNicks.has(n) && parts.length === 1) {
      this.info(`${n} (${this.taggedNicks.get(n)}) ${this.taggedNotes.get(n) ?? ''}`);
      this.info(usage);
      return;
    }
    let color: string;
    let note = this.taggedNotes.get(n) ?? '';
    if (parts[1]) {
      if (TAG_COLORS.includes(parts[1].toLowerCase())) {
        color = parts[1].toLowerCase();
        note = parts[2] ? parts.slice(2).join(' ') : note;
      } else {
        color = TAG_COLORS[Math.floor(Math.random() * TAG_COLORS.length)]!;
        note = parts.slice(1).join(' ');
      }
      if (note.length > 100) note = note.substring(0, 100);
    } else {
      color = TAG_COLORS[Math.floor(Math.random() * TAG_COLORS.length)]!;
    }
    this.taggedNicks.set(n, color);
    this.taggedNotes.set(n, note);
    this.saveTags();
    this.info(`Tagged ${parts[0]} as ${color}.`);
  }

  cmdUNTAG(parts: string[]): void {
    if (parts.length === 0) {
      this.info(this.taggedNicks.size ? this.tagList() : 'No tagged nicks.');
      this.info('Usage. /untag <nick>');
      return;
    }
    if (!nickRegex.test(parts[0]!)) {
      this.error('Invalid nick - /untag <nick> [<color>, <note>]');
      return;
    }
    const n = parts[0]!.toLowerCase();
    this.taggedNicks.delete(n);
    this.taggedNotes.delete(n);
    this.saveTags();
    this.info(`Un-tagged ${n}.`);
  }

  cmdUNTAGALL(parts: string[]): void {
    const c = (parts[0] ?? '').toLowerCase();
    if (c !== 'yes' && c !== 'y') {
      this.error('This command requires confirmation - /untagall yes OR /untagall y');
      return;
    }
    this.taggedNicks.clear();
    this.taggedNotes.clear();
    this.saveTags();
    this.status('Your tags have been cleared.');
  }

  private embedUsage(): void {
    this.info(
      'Usage: /embed <link> OR /e <link> (Valid links: Twitch streams, VODs, clips, Youtube, Rumble, Kick streams, AngelThump streams)',
    );
  }

  cmdEMBED(parts: string[]): void {
    try {
      const hash = convertToHashLink(parts[0]);
      this.lastEmbedHash = hash;
      this.bridge.openExternal(`${this.config.dggOrigin}/bigscreen${hash}`);
      this.info(`Opening ${hash} on Bigscreen in your browser.`);
    } catch (err) {
      this.error((err as Error).message);
      this.embedUsage();
    }
  }

  cmdPOSTEMBED(parts: string[]): void {
    try {
      const hash = convertToHashLink(parts[0]);
      this.source.send('MSG', { data: `${hash} ${parts.slice(1).join(' ')}` });
    } catch (err) {
      if (this.lastEmbedHash) {
        this.source.send('MSG', { data: `${this.lastEmbedHash} ${parts.join(' ')}` });
      } else {
        this.error((err as Error).message === MISSING_ARG_ERROR ? 'Nothing embedded' : (err as Error).message);
        this.info(
          'Usage: /postembed [<link>] [<message>] (Alias: /pe) (Valid links: Twitch streams, VODs, clips, Youtube, Rumble, Kick streams, AngelThump streams)',
        );
      }
    }
  }

  async cmdBANINFO(): Promise<void> {
    this.info('Loading ban info ...');
    try {
      const data = await this.api.banInfo();
      if (data === 'bannotfound') {
        this.info('You have no active bans. Thank you.');
        return;
      }
      const b = isObject(data) ? data : {};
      const by = typeof b.username === 'string' && b.username ? b.username : 'Chat';
      const start = formatFull(toTime(String(b.starttimestamp ?? '')));
      if (!b.endtimestamp) this.info(`Permanent ban by ${by} started on ${start}.`);
      else
        this.info(
          `Temporary ban by ${by} started on ${start} and ending by ${toTime(String(b.endtimestamp)).calendar()}.`,
        );
      if (b.reason) {
        const m = new UserMessage(String(b.reason), new ChatUser(by), String(b.starttimestamp ?? ''));
        m.historical = true;
        this.addMessage(m);
      }
      this.info('End of ban information.');
    } catch {
      this.error('Error loading ban info. Check your profile.');
    }
  }

  cmdOPEN(parts: string[]): void {
    if (!parts[0]) {
      this.error('No nick specified - /open <nick> OR /o <nick>');
      return;
    }
    if (parts.length > 1) {
      this.error('Too many arguments provided - /open <nick> OR /o <nick>');
      return;
    }
    const n = parts[0].toLowerCase();
    if (!nickRegex.test(n)) {
      this.error('Invalid nick - /open <nick> OR /o <nick>');
      return;
    }
    if (n === this.user.username) {
      this.error("Can't open a convo with yourself - /open <nick> OR /o <nick>");
      return;
    }
    if (this.getWindow(n)) this.windowToFront(n);
    else this.openConversation(this.users.get(n)?.displayName ?? parts[0]);
  }

  cmdEXIT(): void {
    const win = this.getActiveWindow();
    if (win !== this.mainWindow) {
      this.windowToFront(MAIN);
      this.removeWindow(win.name);
    }
  }

  cmdREPLY(): void {
    const win = this.getActiveWindow();
    const last = win.lastmessage?.user?.displayName ?? null;
    const username = this.replyUsername ? this.replyUsername : last;
    if (!username) this.info('No one to reply to. :(');
    else this.input.setValue(`/w ${username} `);
    this.input.focus();
  }

  async cmdSTALK(parts: string[]): Promise<void> {
    const args = [...parts];
    if (args[0] && /^\d+$/.test(args[0])) {
      args[1] = args[0];
      args[0] = this.user.username;
    }
    if (!args[0] || !nickRegex.test(args[0].toLowerCase())) {
      this.error('Invalid nick - /stalk <nick> <limit>');
      return;
    }
    if (this.busyStalk) {
      this.error(`Still busy stalking ${args[0]} ...`);
      return;
    }
    this.busyStalk = true;
    const limit = args[1] ? parseInt(args[1], 10) : 3;
    this.info(`Getting messages from ${args[0]} ...`);
    try {
      const d = await this.api.stalk(args[0], limit);
      if (!d || d.lines.length === 0) {
        this.info(`No messages from ${args[0]}.`);
      } else {
        this.info(`Stalked ${args[0]} last seen ${formatFull(toTime(d.lines[d.lines.length - 1]!.timestamp * 1000))}.`);
        for (const line of d.lines) {
          const m = new UserMessage(line.text, new ChatUser(d.nick), line.timestamp * 1000);
          m.historical = true;
          this.addMessage(m);
        }
      }
    } catch (err) {
      if ((err as Error).message === 'needlogin') this.error(ERROR_STRINGS.needlogin!);
      else this.error(`No messages from ${args[0]} received. Try again later.`);
    } finally {
      this.busyStalk = false;
    }
  }

  async cmdMENTIONS(parts: string[]): Promise<void> {
    const args = [...parts];
    if (args[0] && /^\d+$/.test(args[0])) {
      args[1] = args[0];
      args[0] = this.user.username;
    }
    if (!args[0]) args[0] = this.user.username;
    if (!nickRegex.test(args[0].toLowerCase())) {
      this.error('Invalid nick - /mentions <nick> <limit>');
      return;
    }
    if (this.busyMentions) {
      this.error(`Still busy getting ${args[0]}'s mentions`);
      return;
    }
    this.busyMentions = true;
    const limit = args[1] ? parseInt(args[1], 10) : 3;
    this.info(`Getting mentions for ${args[0]} ...`);
    try {
      const d = await this.api.mentions(args[0], limit);
      if (!d || d.length === 0) {
        this.info(`No mentions for ${args[0]}.`);
      } else {
        this.info(`Mentions for ${args[0]} last seen ${formatFull(toTime(d[d.length - 1]!.date * 1000))}.`);
        for (const a of d) {
          const m = new UserMessage(a.text, new ChatUser(a.nick), a.date * 1000);
          m.historical = true;
          this.addMessage(m);
        }
      }
    } catch (err) {
      if ((err as Error).message === 'needlogin') this.error(ERROR_STRINGS.needlogin!);
      else this.error(`No mentions for ${args[0]} received. Try again later.`);
    } finally {
      this.busyMentions = false;
    }
  }

  cmdSHOWPOLL(): void {
    if (this.poll.hasPoll()) this.poll.show();
    else this.error("There hasn't been a poll yet.");
  }

  cmdPOLL(args: string[], command: string): void {
    const slash = `/${command.toLowerCase()}`;
    const { hidden, weighted, parts } = parsePollFlags(args);
    let parsed: { question: string; options: string[]; time: number };
    try {
      parsed = parseQuestionAndTime(parts.join(' '));
    } catch {
      this.info(
        `Usage: ${slash} [--hidden] [--weighted] <question>? <option 1> or <option 2> [or <option 3> [or <option 4> ... [or <option n>]]] [<time>].`,
      );
      return;
    }
    if (this.poll.isStarted()) {
      this.error('Poll already started.');
      return;
    }
    if (!this.user.hasAnyRoles(Roles.ADMIN, Roles.MODERATOR, Roles.POLLS)) {
      this.error('You do not have permission to start a poll.');
      return;
    }
    this.source.send('STARTPOLL', {
      weighted,
      hidden,
      time: parsed.time,
      question: parsed.question,
      options: parsed.options,
    });
  }

  cmdPOLLSTOP(): void {
    if (!this.poll.isStarted()) {
      this.error('No poll started.');
      return;
    }
    if (!this.user.hasAnyRoles(Roles.ADMIN, Roles.MODERATOR, Roles.POLLS)) {
      this.error('You do not have permission to stop this poll.');
      return;
    }
    this.source.send('STOPPOLL', {});
  }

  cmdPIN(parts: string[]): void {
    if (!parts.length) {
      this.error('No message provided - /pin <message>');
      return;
    }
    this.source.send('PIN', { data: parts.join(' ') });
  }

  cmdUNPIN(): void {
    this.source.send('PIN', { data: '' });
  }

  async cmdHOST(argsString: string): Promise<void> {
    const args = parseFlags(argsString);
    let url = args._[0];
    const displayName = typeof args.displayName === 'string' ? args.displayName : undefined;
    const title = typeof args.title === 'string' ? args.title : undefined;
    if (!this.user.hasAnyRoles(Roles.ADMIN, Roles.MODERATOR, Roles.HOST)) {
      this.error(ERROR_STRINGS.nopermission!);
      return;
    }
    if (!url) {
      this.error('No argument provided - /host [--display-name <display-name>] [--title <title>] <url>');
      return;
    }
    if (!url.startsWith('http://') && !url.startsWith('https://')) url = `https://${url}`;
    try {
      new URL(url);
    } catch {
      this.error('Invalid url - /host [--display-name <display-name>] [--title <title>] <url>');
      return;
    }
    const res = await this.api
      .host(url, displayName, title)
      .catch(() => ({ success: false, message: 'Request failed' }));
    if (!res.success) this.error(res.message || 'Request failed');
  }

  async cmdUNHOST(): Promise<void> {
    if (!this.user.hasAnyRoles(Roles.ADMIN, Roles.MODERATOR, Roles.HOST)) {
      this.error(ERROR_STRINGS.nopermission!);
      return;
    }
    const res = await this.api.unhost().catch(() => ({ success: false, message: 'Request failed' }));
    if (!res.success) this.error(res.message || 'Request failed');
  }

  cmdADDPHRASE(parts: string[]): void {
    if (!this.user.hasModPowers()) {
      this.error(ERROR_STRINGS.nopermission!);
      return;
    }
    if (!parts.length) {
      this.error('No phrase provided - /addphrase <phrase>');
      return;
    }
    this.source.send('ADDPHRASE', { data: parts.join(' ') });
  }

  cmdREMOVEPHRASE(parts: string[]): void {
    if (!this.user.hasModPowers()) {
      this.error(ERROR_STRINGS.nopermission!);
      return;
    }
    if (!parts.length) {
      this.error('No phrase provided - /removephrase <phrase>');
      return;
    }
    this.source.send('REMOVEPHRASE', { data: parts.join(' ') });
  }

  // -------------------------------------------------------------------------
  // Misc
  // -------------------------------------------------------------------------

  toggleFavoriteEmote(prefix: string): boolean {
    const exists = this.favoriteEmotes.has(prefix);
    if (exists) this.favoriteEmotes.delete(prefix);
    else this.favoriteEmotes.add(prefix);
    this.set('favoriteemotes', [...this.favoriteEmotes]);
    this.menus.get('emotes')?.invalidate();
    return !exists;
  }

  /** Remove a user's lines from view after ignoring them. */
  removeMessagesByNick(nick: string): void {
    const n = nick.toLowerCase();
    for (const m of this.mainWindow.messages) if (m.user?.username === n) m.ignore(true);
  }

  toggleWatchingFocus(): void {
    this.watchingFocus = !this.watchingFocus;
    this.layout.root.classList.toggle('watching-focus', this.watchingFocus);
    this.layout.setWatchingFocus(this.watchingFocus);
  }
}
