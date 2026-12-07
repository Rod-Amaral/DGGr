// Contract between the main process (network, auth, OS integration) and the
// renderer (the chat client). Everything the renderer can ask of the main
// process goes through `DesktopBridge`, exposed by the preload as
// `window.dggDesktop`.

import type {
  ExternalChatMessage,
  ExternalChatPrefs,
  ExternalKeyField,
  KickMute,
  ExternalSourceId,
  ExternalStatus,
  NgrokStatus,
} from './external-chats';
import type { SkinImageKind } from './skin-files';
import type { LitterboxExpiry, PastedFile, UploadHostId } from './uploads';

export const IPC = {
  wsConnect: 'dgg:ws-connect',
  wsDisconnect: 'dgg:ws-disconnect',
  wsSend: 'dgg:ws-send',
  wsEvent: 'dgg:ws-event',
  http: 'dgg:http',
  clientConfig: 'dgg:client-config',
  login: 'dgg:login',
  logout: 'dgg:logout',
  cookieLogin: 'dgg:cookie-login-open',
  loginKey: 'dgg:login-key',
  savedLogin: 'dgg:saved-login',
  keySubmit: 'dgg:key-submit',
  keyOpenPage: 'dgg:key-open-page',
  cookieOpenBrowser: 'dgg:cookie-open-browser',
  authChanged: 'dgg:auth-changed',
  openExternal: 'dgg:open-external',
  composeDestinyReport: 'dgg:compose-destiny-report',
  openXPost: 'dgg:open-x-post',
  openDggPage: 'dgg:open-dgg-page',
  attention: 'dgg:attention',
  focusWindow: 'dgg:focus-window',
  setUnread: 'dgg:set-unread',
  appInfo: 'dgg:app-info',
  installRelease: 'dgg:install-release',
  windowShown: 'dgg:window-shown',
  menuCommand: 'dgg:menu-command',
  menuReady: 'dgg:menu-ready',
  cookieSubmit: 'dgg:cookie-login',
  cookieCancel: 'dgg:cookie-cancel',
  notify: 'dgg:notify',
  notificationClick: 'dgg:notification-click',
  prefsGet: 'dgg:prefs-get',
  prefsSet: 'dgg:prefs-set',
  prefsChanged: 'dgg:prefs-changed',
  prefsSetUploadHost: 'dgg:prefs-set-upload-host',
  prefsSetLitterboxExpiry: 'dgg:prefs-set-litterbox-expiry',
  uploadOpen: 'dgg:upload-open',
  uploadBrowserOpen: 'dgg:upload-browser-open',
  uploadLinks: 'dgg:upload-links',
  uploadPaste: 'dgg:upload-paste',
  phoneLoginOpen: 'dgg:phone-login-open',
  phoneLoginCode: 'dgg:phone-login-code',
  prefsSetSkin: 'dgg:prefs-set-skin',
  prefsSetReleaseNotified: 'dgg:prefs-set-release-notified',
  skinsList: 'dgg:skins-list',
  skinsSave: 'dgg:skins-save',
  skinsRemove: 'dgg:skins-remove',
  skinsExport: 'dgg:skins-export',
  skinsImport: 'dgg:skins-import',
  skinsPickImage: 'dgg:skins-pick-image',
  /** Main → chat window: another window saved or removed a skin file. */
  skinsChanged: 'dgg:skins-changed',
  prefsSetExternalChats: 'dgg:prefs-set-external-chats',
  externalKeySet: 'dgg:external-key-set',
  externalKeysRemove: 'dgg:external-keys-remove',
  /** Main → chat window: a message from Kick or YouTube (power-user chats). */
  externalMessage: 'dgg:external-message',
  /** Main → every chat window on local credential removal or system resume. */
  kickHistory: 'dgg:kick-history',
  kickMuteSet: 'dgg:kick-mute-set',
  /** Main → chat window: a power-user chat's connection changed (ExternalStatus). */
  externalStatus: 'dgg:external-status',
  externalStatusGet: 'dgg:external-status-get',
  copyText: 'dgg:copy-text',
  externalSignIn: 'dgg:external-sign-in',
  externalSignOut: 'dgg:external-sign-out',
  externalSignInCancel: 'dgg:external-sign-in-cancel',
  externalSend: 'dgg:external-send',
  ngrokStatus: 'dgg:ngrok-status',
  ngrokStatusGet: 'dgg:ngrok-status-get',
  externalModerate: 'dgg:external-moderate',
} as const;

/** Events the main process forwards from the chat websocket. */
export type WsEvent =
  | { type: 'connecting'; url: string }
  | { type: 'open' }
  | { type: 'message'; data: string }
  | { type: 'close'; code: number; reason: string }
  | { type: 'error'; message: string };

export interface HttpRequest {
  url: string;
  method?: 'GET' | 'POST' | 'DELETE' | 'PUT';
  headers?: Record<string, string>;
  body?: string;
  /** Send the destiny.gg session cookies (only honoured for destiny.gg hosts). */
  credentials?: boolean;
}

export interface HttpResponse {
  ok: boolean;
  status: number;
  body: string;
  contentType: string;
  /** Only the allowlisted GitHub REST host exposes these response headers. */
  githubRateLimit?: { retryAfter?: string; remaining?: string; reset?: string };
}

/** Values the official chat page is configured with (scraped at runtime). */
export interface ClientConfig {
  wsUrl: string;
  cdn: string;
  cacheKey: string;
  dggOrigin: string;
  banAppealUrl: string | null;
  profilePhotos: Record<string, string>;
  amazonTags: Record<string, string> | null;
}

export interface AppInfo {
  version: string;
  platform: string;
  electron: string;
  chrome: string;
  /** Whether the native chat window is on screen, including on Android. */
  visible: boolean;
  /** Installed from an app store (Microsoft Store), which delivers updates: no GitHub release checks or installs. */
  updatesFromStore: boolean;
}

export type NotificationKind = 'mention' | 'whisper';

/** A click on a notification: what it was about. */
export interface NotificationClick {
  kind: NotificationKind;
  nick?: string;
  /** For mentions: the chat line it was about (its md5), so the click can show it. */
  ref?: string;
}

/** A notification's line reference, if well formed (an md5 hash). */
export function notificationRef(value: unknown): string | undefined {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value) ? value : undefined;
}

/** Installation is handed to the platform. The OS may still ask the user to confirm. */
export interface ReleaseInstallResult {
  ok: boolean;
  message: string;
  /** Rate-limit information from the public metadata lookup, never from a binary or signed download URL. */
  githubResponse?: Pick<HttpResponse, 'ok' | 'status' | 'body' | 'githubRateLimit'>;
}

/** A desktop notification the chat asks the main process to show. */
export interface DesktopNotification {
  kind: NotificationKind;
  title: string;
  body: string;
  /** For whispers: who sent it (clicking opens that conversation). */
  nick?: string;
  /** The sender is someone the user tagged with /tag (for the "tagged only" prefs). */
  tagged?: boolean;
  /** For mentions: the chat line (md5), handed back on click (NotificationClick.ref). */
  ref?: string;
}

/** App-only preferences (kept by the main process, never synced to destiny.gg). */
export interface AppPrefs {
  /** Closing the window keeps the app running in the tray. */
  closeToTray: boolean;
  /** Start (hidden, in the tray) when the user logs in to the computer. */
  startAtLogin: boolean;
  /** Desktop notification when someone mentions you / your highlights match. */
  notifyMentions: boolean;
  /** Desktop notification for whispers. */
  notifyWhispers: boolean;
  /** Mention notifications only from people the user tagged (/tag). */
  notifyMentionsTaggedOnly: boolean;
  /** Whisper notifications only from people the user tagged (/tag). */
  notifyWhispersTaggedOnly: boolean;
  /** False for development builds (no stable executable to register). */
  canStartAtLogin: boolean;
  /** Site the upload button opens. */
  uploadHost: UploadHostId;
  /** How long Litterbox keeps uploads. */
  litterboxExpiry: LitterboxExpiry;
  /** Id of the skin in use (built-in or the user's own). */
  skin: string;
  /** Show emotes in chat as their name (text) instead of the image. */
  emotesAsText: boolean;
  /** Pasting an image or video into the message box uploads it to the upload site (desktop). */
  pasteUpload: boolean;
  /** Tag of the release the "new version" pop-up was last shown for ('' = none). */
  releaseNotified: string;
  /** Kick and YouTube chats for power users (shared/external-chats.ts). Desktop only. */
  externalChats: ExternalChatPrefs;
  /** Desktop-only local sender mutes, kept independently of chat visibility. */
  kickMutes?: KickMute[];
  /** Which of the user's own API keys are saved (never the keys themselves). */
  externalKeysSaved: ExternalKeyField[];
  /** Services the user signed in to (for sending), with the account name ('' while unknown). */
  externalAccounts: Partial<Record<ExternalSourceId, string>>;
}

export type AppPrefKey =
  | 'closeToTray'
  | 'startAtLogin'
  | 'notifyMentions'
  | 'notifyWhispers'
  | 'notifyMentionsTaggedOnly'
  | 'notifyWhispersTaggedOnly'
  | 'emotesAsText'
  | 'pasteUpload';

/** Commands the app menu sends to the renderer. */
export type MenuCommand =
  | 'reload-chat'
  | 'reconnect'
  | 'focus-input'
  | 'open-settings'
  | 'open-about'
  | 'open-skins'
  | 'toggle-compact'
  | 'feedback'
  /** Power-user chats: Ctrl+. (next chat to send to) and Ctrl+Shift+. ("All" on/off). */
  | 'send-next-chat'
  | 'send-toggle-all';

/** An image the user picked for a skin: a data: URL of a checked image type and size. */
export type SkinImagePick = { cancelled: true } | { error: string } | { dataUrl: string; name: string };

/** A skin file the user picked to import: its text, or why it couldn't be read. */
export type SkinFilePick = { cancelled: true } | { error: string } | { text: string };

export interface DesktopBridge {
  ws: {
    connect(url: string): void;
    disconnect(): void;
    send(frame: string): void;
    onEvent(listener: (event: WsEvent) => void): () => void;
  };
  http(request: HttpRequest): Promise<HttpResponse>;
  clientConfig(): Promise<ClientConfig>;
  auth: {
    login(): void;
    logout(): void;
    cookieLogin(): void;
    /** Log in with a destiny.gg login key (Profile › Developer). */
    loginWithKey(): void;
    /** Desktop: show this login as a QR code for the Android app ("Log in on your phone"). */
    loginOnPhone(): void;
    /** Which login is saved in the app ('key', 'session'), or null for none. */
    savedLogin(): Promise<'key' | 'session' | null>;
    onChanged(listener: () => void): () => void;
  };
  openExternal(url: string): void;
  composeDestinyReport(body: string): Promise<boolean>;
  /** Open the isolated official embed for the public post chosen by the user. */
  openXPost(id: string): Promise<boolean>;
  /** Desktop: put plain text on the clipboard (works without the window having focus). */
  copyText?(text: string): Promise<boolean>;
  openDggPage(url: string): void;
  attention(): void;
  focusWindow(): void;
  setUnread(count: number): void;
  appInfo(): Promise<AppInfo>;
  /** Fetch and verify the official package for a newer release on this device. */
  installRelease(tag: string): Promise<ReleaseInstallResult>;
  /** The chat has returned from the tray, a minimized window, or the Android background. */
  onWindowShown(listener: () => void): () => void;
  onMenuCommand(listener: (command: MenuCommand) => void): () => void;
  /** Show a desktop notification (the main process applies the user's prefs). */
  notify(notification: DesktopNotification): void;
  onNotificationClick(listener: (click: NotificationClick) => void): () => void;
  prefs: {
    get(): Promise<AppPrefs>;
    set(key: AppPrefKey, value: boolean): void;
    setUploadHost(id: UploadHostId): void;
    setLitterboxExpiry(id: LitterboxExpiry): void;
    setSkin(id: string): void;
    /** Remember that the "new version" pop-up was shown for this release tag. */
    setReleaseNotified(tag: string): void;
    /** Power-user chats: the whole set of choices, validated by the main process. */
    setExternalChats(prefs: ExternalChatPrefs): void;
    onChanged(listener: (prefs: AppPrefs) => void): () => void;
  };
  /**
   * Kick and YouTube chats for power users. Desktop only; Android leaves it out.
   * Keys go in and are never handed back: `prefs` only says which are saved.
   */
  externalChats?: {
    /** Encrypt and save one of the user's keys. False if it isn't plausible or can't be stored safely. */
    setKey(field: ExternalKeyField, value: string): Promise<boolean>;
    /** Delete every saved key of one service. */
    removeKeys(source: ExternalSourceId): Promise<boolean>;
    onMessage(listener: (message: ExternalChatMessage) => void): () => void;
    onKickHistory(listener: (action: 'clear' | 'expire') => void): () => void;
    /** A null name unmutes this Kick account. */
    setKickMute(id: number, name: string | null): Promise<boolean>;
    /** Each chat's current connection state. */
    status(): Promise<ExternalStatus[]>;
    onStatus(listener: (status: ExternalStatus) => void): () => void;
    /** The ngrok DGGr starts for Kick chat ("Start ngrok with DGGr"). */
    ngrokStatus(): Promise<NgrokStatus | null>;
    onNgrokStatus(listener: (status: NgrokStatus) => void): () => void;
    /** Sign in to the service in the system browser (for sending). */
    signIn(source: ExternalSourceId): Promise<{ ok: boolean; error?: string }>;
    /** Stop waiting for a sign-in that's open in the browser. False if none was. */
    cancelSignIn(): Promise<boolean>;
    signOut(source: ExternalSourceId): Promise<boolean>;
    /** Send a chat message as the signed-in user; `message` is the line to show at once. */
    send(
      source: ExternalSourceId,
      text: string,
    ): Promise<{ ok: boolean; error?: string; message?: ExternalChatMessage | null }>;
    /** A Kick or YouTube moderation command (/ban, /timeout, /unban) as the signed-in user; `info` says what was done. */
    moderate(source: ExternalSourceId, line: string): Promise<{ ok: boolean; error?: string; info?: string }>;
  };
  upload: {
    /** Open the chosen file host. Imgur opens in the user's browser. */
    open(): void;
    /** Desktop: whether the browser opened after an Imgur upload was requested. */
    onBrowserOpen?(listener: (opened: boolean) => void): () => void;
    /** Links from a finished upload, to put into the chat input. */
    onLinks(listener: (urls: string[]) => void): () => void;
    /**
     * Upload images or videos pasted into the message box (needs the pasteUpload pref).
     * False if they weren't taken (the bridge has said why).
     */
    paste(files: PastedFile[]): boolean;
  };
  /**
   * The user's own skins, kept as files on the device (desktop: the app's data
   * folder; Android: the app's private files). The renderer validates every
   * skin it reads (core/skins/model.ts); this side checks ids and sizes.
   */
  skins: {
    /** The saved skin files' text. */
    list(): Promise<string[]>;
    save(id: string, json: string): Promise<boolean>;
    /** True once the skin file is gone, including an already absent file. */
    remove(id: string): Promise<boolean>;
    /** Save dialog for a skin file; false if cancelled or failed. */
    exportFile(fileName: string, json: string): Promise<boolean>;
    /** Open dialog for a skin file. */
    importFile(): Promise<SkinFilePick>;
    /** Pick an image for a background, icon or emote. */
    pickImage(kind: SkinImageKind): Promise<SkinImagePick>;
    /**
     * Another window of the app saved or removed a skin file (desktop, with
     * several chat windows). Android has one window and leaves it out.
     */
    onChanged?(listener: () => void): () => void;
  };
}
