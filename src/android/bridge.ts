// window.dggDesktop for the Android app: the same contract the Electron
// preload provides (src/shared/ipc.ts), backed by the native DggNative plugin.
// The chat client (src/renderer) runs unchanged on top of it.

import {
  notificationRef,
  type AppInfo,
  type AppPrefKey,
  type AppPrefs,
  type DesktopBridge,
  type HttpRequest,
  type HttpResponse,
  type MenuCommand,
  type NotificationClick,
  type SkinFilePick,
  type SkinImagePick,
  type WsEvent,
} from '../shared/ipc';
import { DEFAULT_CONFIG, parseClientConfig } from '../main/client-config';
import { extractUploadLinks } from '../main/upload-links';
import {
  bytesToBase64,
  litterboxExpiry,
  PASTE_UPLOAD_MAX_BYTES_ANDROID,
  pasteFileName,
  uploadHost,
  type LitterboxExpiry,
  type PastedFile,
  type UploadHostId,
} from '../shared/uploads';
import { DggNative } from './native';
import { isReleaseTag } from '../renderer/core/releases';
import { MAX_IMAGE_BYTES, SKIN_ID_RE, skinFileName, sniffImageMime, type SkinImageKind } from '../shared/skin-files';
import { showLoginDialog, type LoginMode } from './login-dialog';
import { loadPrefs, savePrefs } from './prefs';
import { reconnectOnReturn } from './resume';
import { draftToKeep, draftToRestore } from './draft';

const DGG_ORIGIN = 'https://www.destiny.gg';

/** The device's network state, from Android. Applied to the chat once it exists (syncChat). */
let networkOnline = true;
// Whether DGGr is on screen, from Android itself (appState). The page's own
// focus (document.hasFocus) is often false in the WebView while the chat is
// open, so it can't decide whether to notify. A page rebuilt while DGGr is in
// the background (MainActivity, after Android reclaimed the renderer) learns
// that before the chat starts.
let appActive = true;

/**
 * Puts back the message that was being written when Android closed DGGr
 * (main.ts, right after boot). The stored copy is deleted once DGGr is on
 * screen; a page started in the background keeps it until then.
 */
export async function restoreDraft(): Promise<void> {
  const chat = window.__dggChat;
  if (!chat) return;
  const saved = await DggNative.draftGet().catch(() => ({ text: '' }));
  const text = draftToRestore(chat.input.el.value, String(saved.text ?? ''));
  if (text !== null) chat.input.setValue(text);
  if (appActive) void DggNative.draftSet({ text: '' }).catch(() => {});
}

/** Gives the chat what the native side reported before it started (main.ts, right after boot). */
export function syncChat(): void {
  const chat = window.__dggChat;
  if (!chat) return;
  chat.source.setOnline(networkOnline);
  if (!appActive) chat.setAppActive(false);
}

type Listener<T> = (value: T) => void;

function emitter<T>() {
  const listeners = new Set<Listener<T>>();
  return {
    on(listener: Listener<T>): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(value: T): void {
      for (const l of [...listeners]) l(value);
    },
  };
}

/** Where keyboard images go: the upload site while "Upload pasted images and videos" is on ('' = nowhere). */
function pasteTarget(prefs: AppPrefs): 'femboy' | 'litterbox' | '' {
  const host = uploadHost(prefs.uploadHost).id;
  return prefs.pasteUpload && host !== 'imgur' ? host : '';
}

export function createAndroidBridge(): DesktopBridge {
  const authChanged = emitter<void>();
  const prefsChanged = emitter<AppPrefs>();
  const menuCommands = emitter<MenuCommand>();
  const windowShown = emitter<void>();
  const uploadLinks = emitter<string[]>();
  let uploading = false;
  // Status lines in the chat (the upload has no window of its own on Android).
  const note = (text: string) => window.__dggChat?.info(text);
  let prefs = loadPrefs(localStorage);

  const setPrefs = (next: AppPrefs) => {
    const backgroundChanged = next.closeToTray !== prefs.closeToTray;
    // Turning on the background connection or a notification asks for the
    // notification permission (the "connected" notification needs it too).
    const ask =
      (next.closeToTray && !prefs.closeToTray) ||
      (next.notifyMentions && !prefs.notifyMentions) ||
      (next.notifyWhispers && !prefs.notifyWhispers);
    const pasteChanged = pasteTarget(next) !== pasteTarget(prefs) || next.litterboxExpiry !== prefs.litterboxExpiry;
    prefs = next;
    savePrefs(localStorage, prefs);
    if (pasteChanged) syncPasteUpload();
    if (backgroundChanged || ask) void DggNative.setBackgroundMode({ stayConnected: prefs.closeToTray, ask });
    prefsChanged.emit({ ...prefs });
  };

  // Background: by default the connection closes when the app is left and opens
  // again when it's back (no reconnects or logins in the background). With
  // "Stay connected in the background" (closeToTray) it stays open.
  void DggNative.setBackgroundMode({ stayConnected: prefs.closeToTray });
  void DggNative.addListener('appState', (e) => {
    appActive = e.active;
    if (e.active && e.reopened) windowShown.emit();
    const chat = window.__dggChat;
    if (!chat) return;
    chat.setAppActive(e.active);
    // The unsent message is kept natively only while DGGr is away (draft.ts).
    void DggNative.draftSet({ text: e.active ? '' : draftToKeep(chat.input.el.value) }).catch(() => {});
    if (!e.active) {
      if (!prefs.closeToTray) chat.pauseConnection(); // stop retry timers too
      return;
    }
    // Back in front: reconnect if the connection was closed, dropped or went silent (resume.ts).
    const s = chat.source;
    const state = { wasPaused: e.wasPaused, silentMs: e.silentMs, connected: s.isConnected(), connecting: s.isConnecting() };
    if (reconnectOnReturn(state)) chat.reconnect({ quiet: true });
  });
  // Offline (no signal, airplane mode, Doze without "Stay connected"): no retries
  // until the network is back, then one connect straight away.
  const setOnline = (online: boolean) => {
    networkOnline = online;
    window.__dggChat?.source.setOnline(online);
  };
  void DggNative.networkState()
    .then((r) => setOnline(r.online !== false))
    .catch(() => {});
  void DggNative.addListener('network', (e) => {
    setOnline(e.online !== false);
    // A new default network (Wi-Fi to mobile data, or back after a drop): the open
    // socket belongs to the old one and would look connected until a ping failed.
    const chat = window.__dggChat;
    if (e.online !== false && e.changed === true && chat?.source.isConnected()) chat.reconnect({ quiet: true });
  });

  const http = (request: HttpRequest): Promise<HttpResponse> =>
    DggNative.http({
      url: String(request.url),
      method: request.method ?? 'GET',
      headers: request.headers ? { ...request.headers } : {},
      body: request.body,
      credentials: request.credentials === true,
    }).catch(() => ({ ok: false, status: 0, body: 'failed', contentType: '' }));

  const login = (mode: LoginMode) =>
    showLoginDialog({
      mode,
      startWebsiteLogin: () => DggNative.startWebsiteLogin(),
      submitKey: (key) => DggNative.setLoginKey({ key }),
      submitCookies: (sid, rememberme) => DggNative.setSessionCookies({ sid, rememberme }),
      scanQr: () => DggNative.scanLoginQr(),
      openUrl: (url) => bridge.openExternal(url),
      onLoggedIn: () => authChanged.emit(),
    });

  // Keyboard images (Gboard's clipboard, GIFs, stickers) for "Upload pasted images and videos":
  // the native side accepts them only while the setting is on with kappalol.com or Litterbox.
  const syncPasteUpload = () =>
    void DggNative.setPasteUpload({ host: pasteTarget(prefs), time: prefs.litterboxExpiry }).catch(() => {});
  syncPasteUpload();
  void DggNative.addListener('keyboardUpload', (e) => {
    const label = uploadHost(prefs.uploadHost).label;
    if (e.error) {
      note(`That pasted file is too big to upload from the phone (at most ${PASTE_UPLOAD_MAX_BYTES_ANDROID / 1024 / 1024} MB).`);
    } else if (e.started) {
      note(`Uploading the pasted ${e.type?.startsWith('video/') ? 'video' : 'image'} to ${label}. The link goes into your message when it’s done.`);
    } else {
      const host = e.url?.startsWith('https://litterbox.catbox.moe/') ? 'litterbox' : 'femboy';
      const links = extractUploadLinks({ host, url: e.url ?? '', status: e.status ?? 0, body: e.body ?? '' });
      if (links.length) uploadLinks.emit(links);
      else note(`The upload to ${label} failed${e.status ? ` (HTTP ${e.status})` : ''}. Try again or pick another site in Settings.`);
    }
  });

  void DggNative.addListener('uploadStarted', (e) => {
    const mb = e.size > 0 ? ` (${(e.size / 1048576).toFixed(1)} MB)` : '';
    note(`Uploading ${e.name}${mb} to ${uploadHost(prefs.uploadHost).label}…`);
  });

  const bridge: DesktopBridge = {
    ws: {
      connect: (url: string) => void DggNative.wsConnect({ url: String(url) }),
      disconnect: () => void DggNative.wsDisconnect(),
      send: (frame: string) => void DggNative.wsSend({ frame: String(frame) }),
      onEvent: (listener: (event: WsEvent) => void) => {
        const handle = DggNative.addListener('ws', listener);
        return () => void handle.then((h) => h.remove());
      },
    },
    http,
    clientConfig: async () => {
      // Like the desktop app: loading the chat page also lets the site turn a
      // `rememberme` cookie into a fresh session before the websocket connects.
      const res = await http({
        url: `${DGG_ORIGIN}/embed/chat`,
        credentials: true,
        headers: { Accept: 'text/html,application/xhtml+xml' },
      });
      if (!res.ok) return { ...DEFAULT_CONFIG, cacheKey: String(Date.now()) };
      const config = parseClientConfig(res.body);
      if (!config.cacheKey) config.cacheKey = String(Date.now());
      return config;
    },
    auth: {
      login: () => login('website'),
      logout: () => {
        if (!window.confirm('Log out of destiny.gg in DGGr?')) return;
        void DggNative.logout().then(() => authChanged.emit());
      },
      cookieLogin: () => login('cookies'),
      loginWithKey: () => login('key'),
      loginOnPhone: () => {},
      savedLogin: () =>
        DggNative.savedLogin()
          .then((r) => r.value)
          .catch(() => null),
      onChanged: (listener: () => void) => authChanged.on(listener),
    },
    composeDestinyReport: async (body) => (await DggNative.composeDestinyReport({ body })).ok,
    openXPost: async (id: string) => (await DggNative.openXPost({ id })).ok,
    openExternal: (url: string) => void DggNative.openUrl({ url: String(url) }),
    installRelease: (tag: string) => DggNative.installRelease({ tag }),
    openDggPage: (url: string) => void DggNative.openUrl({ url: String(url) }),
    attention: () => {},
    focusWindow: () => {},
    setUnread: () => {},
    appInfo: async (): Promise<AppInfo> => {
      const info = await DggNative.appInfo().catch(() => ({ version: '', webView: '', visible: false }));
      return {
        version: info.version,
        platform: 'android',
        electron: '',
        chrome: info.webView,
        visible: info.visible,
        updatesFromStore: false,
      };
    },
    onWindowShown: (listener: () => void) => windowShown.on(listener),
    onMenuCommand: (listener: (command: MenuCommand) => void) => menuCommands.on(listener),
    // Only while staying connected in the background, and only for what the user turned on (off by default).
    notify: (n) => {
      // Never while the chat is open: you're already looking at it.
      if (appActive) return;
      if (!prefs.closeToTray) return;
      const whisper = n.kind === 'whisper';
      if (whisper ? !prefs.notifyWhispers : !prefs.notifyMentions) return;
      if ((whisper ? prefs.notifyWhispersTaggedOnly : prefs.notifyMentionsTaggedOnly) && n.tagged !== true) return;
      void DggNative.showNotification({
        kind: n.kind === 'whisper' ? 'whisper' : 'mention',
        title: String(n.title ?? ''),
        body: String(n.body ?? ''),
        nick: n.nick === undefined ? undefined : String(n.nick),
        ref: notificationRef(n.ref),
      });
    },
    onNotificationClick: (listener: (click: NotificationClick) => void) => {
      const handle = DggNative.addListener('notificationClick', (e) =>
        listener({ kind: e.kind === 'whisper' ? 'whisper' : 'mention', nick: e.nick, ref: notificationRef(e.ref) }),
      );
      // A tap on a notification can also start the app from scratch (Android had closed it).
      // Its line is gone with the old page, so it opens at the latest messages.
      void DggNative.takeLaunchNotification()
        .then((e) => {
          if (e.kind) listener({ kind: e.kind, nick: e.nick });
        })
        .catch(() => {});
      return () => void handle.then((h) => h.remove());
    },
    prefs: {
      get: async () => ({ ...prefs }),
      set: (key: AppPrefKey, value: boolean) => {
        // closeToTray = "Stay connected in the background" on Android; start-at-login doesn't apply.
        if (key === 'startAtLogin') return;
        setPrefs({ ...prefs, [key]: value === true });
      },
      setUploadHost: (id: UploadHostId) => setPrefs({ ...prefs, uploadHost: uploadHost(id).id }),
      setLitterboxExpiry: (id: LitterboxExpiry) => setPrefs({ ...prefs, litterboxExpiry: litterboxExpiry(id) }),
      setReleaseNotified: (tag: string) => {
        if (isReleaseTag(tag) && tag !== prefs.releaseNotified) setPrefs({ ...prefs, releaseNotified: tag });
      },
      setSkin: (id: string) => {
        if (typeof id === 'string' && SKIN_ID_RE.test(id) && id !== prefs.skin) setPrefs({ ...prefs, skin: id });
      },
      // Power-user chats are desktop only for now; Android keeps them off.
      setExternalChats: () => {},
      onChanged: (listener: (p: AppPrefs) => void) => prefsChanged.on(listener),
    },
    upload: {
      open: () => {
        const host = uploadHost(prefs.uploadHost);
        if (host.id === 'imgur') {
          // Imgur's upload API needs a registered app key, so on Android its page
          // opens in the browser and the link is copied by hand.
          void DggNative.openUrl({ url: host.url });
          note('Imgur opened in your browser: copy the link from there. Automatic pasting works with kappalol.com and Litterbox (Settings).');
          return;
        }
        if (uploading) {
          note('An upload is still in progress.');
          return;
        }
        uploading = true;
        DggNative.uploadFile({ host: host.id, time: prefs.litterboxExpiry })
          .then((res) => {
            if (res.cancelled) return;
            const links = extractUploadLinks({
              host: host.id,
              url: res.url ?? '',
              status: res.status ?? 0,
              body: res.body ?? '',
            });
            if (links.length) uploadLinks.emit(links);
            else note(`The upload to ${host.label} failed${res.status ? ` (HTTP ${res.status})` : ''}. Try again or pick another site in Settings.`);
          })
          .catch((err: unknown) => note(`Upload failed: ${err instanceof Error ? err.message : String(err)}`))
          .finally(() => {
            uploading = false;
          });
      },
      // Pasted images and videos go straight to the host's upload API, one after the other,
      // and all their links go into the message together.
      paste: (files: PastedFile[]) => {
        const host = uploadHost(prefs.uploadHost);
        if (host.id === 'imgur') {
          note('Pasting to upload works with kappalol.com and Litterbox on Android. Pick one in Settings › Upload site.');
          return false;
        }
        if (uploading) {
          note('An upload is still in progress.');
          return false;
        }
        if (files.some((f) => f.data.byteLength > PASTE_UPLOAD_MAX_BYTES_ANDROID)) {
          note(`That paste is too big to upload from the phone (at most ${PASTE_UPLOAD_MAX_BYTES_ANDROID / 1024 / 1024} MB per file).`);
          return false;
        }
        const hostId = host.id; // Only the two in-app upload hosts reach this point.
        uploading = true;
        void (async () => {
          const links: string[] = [];
          let failed = '';
          for (const [index, file] of files.entries()) {
            try {
              const res = await DggNative.uploadBytes({
                host: hostId,
                time: prefs.litterboxExpiry,
                name: pasteFileName(file.name, file.type, index),
                type: file.type,
                data: bytesToBase64(file.data),
              });
              const found = extractUploadLinks({ host: host.id, url: res.url ?? '', status: res.status ?? 0, body: res.body ?? '' });
              if (found.length) links.push(...found);
              else failed = `The upload to ${host.label} failed${res.status ? ` (HTTP ${res.status})` : ''}. Try again or pick another site in Settings.`;
            } catch (err) {
              failed = `Upload failed: ${err instanceof Error ? err.message : String(err)}`;
            }
          }
          uploading = false;
          if (links.length) uploadLinks.emit(links);
          if (failed) note(failed);
        })();
        return true;
      },
      onLinks: (listener: (urls: string[]) => void) => uploadLinks.on(listener),
    },
    skins: {
      list: async () => (await DggNative.skinsList().catch(() => ({ items: [] }))).items ?? [],
      save: async (id: string, json: string) =>
        (await DggNative.skinsSave({ id: String(id), json: String(json) }).catch(() => ({ ok: false }))).ok === true,
      remove: async (id: string) =>
        (await DggNative.skinsRemove({ id: String(id) }).catch(() => ({ ok: false }))).ok === true,
      exportFile: async (fileName: string, json: string) =>
        (await DggNative.skinsExport({ fileName: skinFileName(fileName), json: String(json) }).catch(() => ({
          saved: false,
        }))).saved === true,
      importFile: async (): Promise<SkinFilePick> => {
        try {
          const r = await DggNative.skinsImport();
          if (r.error) return { error: r.error };
          if (typeof r.text === 'string') return { text: r.text };
        } catch {
          return { error: 'Couldn’t read that file.' };
        }
        return { cancelled: true };
      },
      pickImage: async (kind: SkinImageKind): Promise<SkinImagePick> => {
        try {
          // Larger images are shrunk by the chat side (which also drops their metadata).
          const r = await DggNative.pickImage({ maxBytes: Math.max(MAX_IMAGE_BYTES[kind], 20 * 1024 * 1024) });
          if (r.error) return { error: r.error };
          if (!r.base64) return { cancelled: true };
          const head = Uint8Array.from(atob(r.base64.slice(0, 24)), (c) => c.charCodeAt(0));
          const mime = sniffImageMime(head);
          if (!mime) return { error: 'That file isn’t a PNG, JPEG, WebP or GIF image.' };
          return { dataUrl: `data:${mime};base64,${r.base64}`, name: r.name ?? 'image' };
        } catch {
          return { error: 'Couldn’t read that image.' };
        }
      },
    },
  };
  return bridge;
}
