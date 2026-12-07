// The Android app's native side (android/app/src/main/java/.../DggNativePlugin.java).
// It does what the desktop main process does: the chat websocket (with the
// destiny.gg Origin and the user's cookies), allowlisted HTTP, and the saved
// login. Cookies and keys never reach the web view.

import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { HttpRequest, HttpResponse, ReleaseInstallResult, WsEvent } from '../shared/ipc';
import type { LitterboxExpiry } from '../shared/uploads';

export interface WebsiteLoginResult {
  ok: boolean;
  browserLogin?: boolean;
  cancelled?: boolean;
  error?: string;
}

export interface DggNativePlugin {
  wsConnect(options: { url: string }): Promise<void>;
  wsSend(options: { frame: string }): Promise<void>;
  wsDisconnect(): Promise<void>;
  addListener(event: 'ws', listener: (event: WsEvent) => void): Promise<PluginListenerHandle>;

  http(request: HttpRequest): Promise<HttpResponse>;

  /** Opens destiny.gg's own sign-in page and reports the result without returning cookies. */
  startWebsiteLogin(): Promise<WebsiteLoginResult>;
  /** Google's QR scanner, for "Scan from desktop" (raw text, or cancelled). */
  scanLoginQr(): Promise<{ value?: string; cancelled?: boolean }>;
  /** Stores a destiny.gg login key (replaces any other saved login). */
  setLoginKey(options: { key: string }): Promise<{ ok: boolean; error?: string }>;
  /** Stores website session cookies (replaces any other saved login). */
  setSessionCookies(options: { sid: string; rememberme: string }): Promise<{ ok: boolean; error?: string }>;
  logout(): Promise<void>;
  savedLogin(): Promise<{ value: 'key' | 'session' | null }>;

  /**
   * System file picker, then a direct upload to the file host's upload API.
   * Resolves with the host's raw response (the link is taken out of it with
   * src/main/upload-links.ts), or `cancelled` if nothing was picked.
   */
  uploadFile(options: { host: 'femboy' | 'litterbox'; time?: LitterboxExpiry }): Promise<{
    cancelled: boolean;
    url?: string;
    status?: number;
    body?: string;
  }>;
  /** "Upload pasted images and videos": one pasted file (base64), uploaded like uploadFile. */
  uploadBytes(options: {
    host: 'femboy' | 'litterbox';
    time?: LitterboxExpiry;
    name: string;
    type: string;
    data: string;
  }): Promise<{ cancelled: boolean; url?: string; status?: number; body?: string }>;
  /**
   * Images and videos from the keyboard (Gboard's clipboard, GIFs, stickers): where to
   * upload them, or '' to not accept them (the keyboard then says DGGr can't take images).
   */
  setPasteUpload(options: { host: 'femboy' | 'litterbox' | ''; time: LitterboxExpiry }): Promise<void>;
  /** A keyboard image upload: `started`, `error`, or the host's raw response like uploadFile. */
  addListener(
    event: 'keyboardUpload',
    listener: (e: { started?: boolean; type?: string; error?: string; url?: string; status?: number; body?: string }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(event: 'uploadStarted', listener: (e: { name: string; size: number }) => void): Promise<PluginListenerHandle>;

  /** Shows a mention/whisper notification (the web side applies the user's settings). */
  showNotification(options: {
    kind: 'mention' | 'whisper';
    title: string;
    body: string;
    nick?: string;
    /** The chat line a mention is about (md5), handed back on a tap. */
    ref?: string;
  }): Promise<void>;
  addListener(
    event: 'notificationClick',
    listener: (e: { kind: 'mention' | 'whisper'; nick?: string; ref?: string }) => void,
  ): Promise<PluginListenerHandle>;

  /** The notification that started the app from scratch (once), if any. */
  takeLaunchNotification(): Promise<{ kind?: 'mention' | 'whisper'; nick?: string; ref?: string }>;

  /** Whether the device has a network connection now. */
  networkState(): Promise<{ online: boolean }>;
  /** The device lost its network or got one back; `changed`: a different network than before. */
  addListener(event: 'network', listener: (e: { online: boolean; changed?: boolean }) => void): Promise<PluginListenerHandle>;

  /** The user's "Stay connected in the background" choice; `ask`: they just turned it on (asks for notifications). */
  setBackgroundMode(options: { stayConnected: boolean; ask?: boolean }): Promise<void>;
  /**
   * The app went to the background (`active: false`) or came back. Coming back,
   * `silentMs` is how long the open socket has had nothing from the server.
   * Kept until the page listens (a page rebuilt in the background learns it's there).
   */
  addListener(
    event: 'appState',
    listener: (e: { active: boolean; wasPaused?: boolean; reopened?: boolean; silentMs?: number }) => void,
  ): Promise<PluginListenerHandle>;

  /** The unsent message while the app is in the background (src/android/draft.ts); "" deletes it. */
  draftSet(options: { text: string }): Promise<void>;
  draftGet(): Promise<{ text: string }>;

  /** Durable copy of the web view's localStorage (src/android/storage.ts). */
  storageGetAll(): Promise<{ items: Record<string, string>; removed: string[] }>;
  storageSet(options: { key: string; value: string }): Promise<void>;
  storageRemove(options: { key: string }): Promise<void>;
  storageClear(options: { keys: string[] }): Promise<void>;

  /** The user's skins: files in the app's private storage (ids and sizes checked natively). */
  skinsList(): Promise<{ items: string[] }>;
  skinsSave(options: { id: string; json: string }): Promise<{ ok: boolean }>;
  skinsRemove(options: { id: string }): Promise<{ ok: boolean }>;
  /** System "save as" for a skin file. */
  skinsExport(options: { fileName: string; json: string }): Promise<{ saved: boolean }>;
  /** System file picker for a skin file: its text. */
  skinsImport(): Promise<{ cancelled?: boolean; error?: string; text?: string }>;
  /** System image picker: the file as base64 (up to maxBytes). */
  pickImage(options: { maxBytes: number }): Promise<{
    cancelled?: boolean;
    error?: string;
    base64?: string;
    name?: string;
  }>;

  /** Opens the official embed in an isolated WebView after the viewer consents. */
  openXPost(options: { id: string }): Promise<{ ok: boolean }>;
  /** Opens an http(s) link in the user's browser. */
  openUrl(options: { url: string }): Promise<void>;
  composeDestinyReport(options: { body: string }): Promise<{ ok: boolean }>;
  installRelease(options: { tag: string }): Promise<ReleaseInstallResult>;
  appInfo(): Promise<{ version: string; webView: string; visible: boolean }>;
}

export const DggNative = registerPlugin<DggNativePlugin>('DggNative');
