import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  IPC,
  type AppPrefKey,
  type AppPrefs,
  type DesktopBridge,
  type DesktopNotification,
  type HttpRequest,
  type MenuCommand,
  type NotificationClick,
  type ReleaseInstallResult,
  type WsEvent,
} from '../shared/ipc';
import type {
  ExternalChatMessage,
  ExternalChatPrefs,
  ExternalKeyField,
  ExternalSourceId,
  ExternalStatus,
  NgrokStatus,
} from '../shared/external-chats';
import type { SkinImageKind } from '../shared/skin-files';
import type { LitterboxExpiry, PastedFile, UploadHostId } from '../shared/uploads';

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: T) => listener(payload);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const bridge: DesktopBridge = {
  ws: {
    connect: (url: string) => ipcRenderer.send(IPC.wsConnect, String(url)),
    disconnect: () => ipcRenderer.send(IPC.wsDisconnect),
    send: (frame: string) => ipcRenderer.send(IPC.wsSend, String(frame)),
    onEvent: (listener: (event: WsEvent) => void) => subscribe<WsEvent>(IPC.wsEvent, listener),
  },
  http: (request: HttpRequest) =>
    ipcRenderer.invoke(IPC.http, {
      url: String(request.url),
      method: request.method,
      headers: request.headers ? { ...request.headers } : undefined,
      body: request.body,
      credentials: request.credentials === true,
    }),
  clientConfig: () => ipcRenderer.invoke(IPC.clientConfig),
  auth: {
    login: () => ipcRenderer.send(IPC.login),
    logout: () => ipcRenderer.send(IPC.logout),
    cookieLogin: () => ipcRenderer.send(IPC.cookieLogin),
    loginWithKey: () => ipcRenderer.send(IPC.loginKey),
    loginOnPhone: () => ipcRenderer.send(IPC.phoneLoginOpen),
    savedLogin: () => ipcRenderer.invoke(IPC.savedLogin),
    onChanged: (listener: () => void) => subscribe<void>(IPC.authChanged, () => listener()),
  },
  openExternal: (url: string) => ipcRenderer.send(IPC.openExternal, String(url)),
  composeDestinyReport: async (body: string) => (await ipcRenderer.invoke(IPC.composeDestinyReport, body)) === true,
  openXPost: (id: string) => ipcRenderer.invoke(IPC.openXPost, id),
  copyText: async (text: string) => (await ipcRenderer.invoke(IPC.copyText, String(text))) === true,
  openDggPage: (url: string) => ipcRenderer.send(IPC.openDggPage, String(url)),
  attention: () => ipcRenderer.send(IPC.attention),
  focusWindow: () => ipcRenderer.send(IPC.focusWindow),
  setUnread: (count: number) => ipcRenderer.send(IPC.setUnread, Number(count)),
  appInfo: () => ipcRenderer.invoke(IPC.appInfo),
  installRelease: (tag: string): Promise<ReleaseInstallResult> => ipcRenderer.invoke(IPC.installRelease, tag),
  onWindowShown: (listener: () => void) => subscribe<void>(IPC.windowShown, listener),
  onMenuCommand: (listener: (command: MenuCommand) => void) => {
    const unsubscribe = subscribe<MenuCommand>(IPC.menuCommand, listener);
    ipcRenderer.send(IPC.menuReady);
    return unsubscribe;
  },
  notify: (n: DesktopNotification) =>
    ipcRenderer.send(IPC.notify, {
      kind: n.kind === 'whisper' ? 'whisper' : 'mention',
      title: String(n.title ?? ''),
      body: String(n.body ?? ''),
      nick: n.nick === undefined ? undefined : String(n.nick),
      tagged: n.tagged === true,
      ref: n.ref === undefined ? undefined : String(n.ref),
    }),
  onNotificationClick: (listener: (click: NotificationClick) => void) =>
    subscribe<NotificationClick>(IPC.notificationClick, listener),
  prefs: {
    get: () => ipcRenderer.invoke(IPC.prefsGet),
    set: (key: AppPrefKey, value: boolean) => ipcRenderer.send(IPC.prefsSet, String(key), value === true),
    setUploadHost: (id: UploadHostId) => ipcRenderer.send(IPC.prefsSetUploadHost, String(id)),
    setLitterboxExpiry: (id: LitterboxExpiry) => ipcRenderer.send(IPC.prefsSetLitterboxExpiry, String(id)),
    setSkin: (id: string) => ipcRenderer.send(IPC.prefsSetSkin, String(id)),
    setReleaseNotified: (tag: string) => ipcRenderer.send(IPC.prefsSetReleaseNotified, String(tag)),
    // Plain data only; the main process checks every field (parseExternalChats).
    setExternalChats: (prefs: ExternalChatPrefs) =>
      ipcRenderer.send(IPC.prefsSetExternalChats, JSON.parse(JSON.stringify(prefs ?? {}))),
    onChanged: (listener: (prefs: AppPrefs) => void) => subscribe<AppPrefs>(IPC.prefsChanged, listener),
  },
  externalChats: {
    setKey: async (field: ExternalKeyField, value: string) =>
      (await ipcRenderer.invoke(IPC.externalKeySet, String(field), String(value))) === true,
    removeKeys: async (source: ExternalSourceId) =>
      (await ipcRenderer.invoke(IPC.externalKeysRemove, String(source))) === true,
    onMessage: (listener: (message: ExternalChatMessage) => void) =>
      subscribe<ExternalChatMessage>(IPC.externalMessage, listener),
    setKickMute: (id: number, name: string | null) => ipcRenderer.invoke(IPC.kickMuteSet, id, name),
    onKickHistory: (listener: (action: 'clear' | 'expire') => void) => subscribe(IPC.kickHistory, listener),
    status: () => ipcRenderer.invoke(IPC.externalStatusGet),
    onStatus: (listener: (status: ExternalStatus) => void) => subscribe<ExternalStatus>(IPC.externalStatus, listener),
    ngrokStatus: () => ipcRenderer.invoke(IPC.ngrokStatusGet),
    onNgrokStatus: (listener: (status: NgrokStatus) => void) => subscribe<NgrokStatus>(IPC.ngrokStatus, listener),
    signIn: (source: ExternalSourceId) => ipcRenderer.invoke(IPC.externalSignIn, String(source)),
    cancelSignIn: async () => (await ipcRenderer.invoke(IPC.externalSignInCancel)) === true,
    signOut: async (source: ExternalSourceId) =>
      (await ipcRenderer.invoke(IPC.externalSignOut, String(source))) === true,
    send: (source: ExternalSourceId, text: string) =>
      ipcRenderer.invoke(IPC.externalSend, String(source), String(text)),
    moderate: (source: ExternalSourceId, line: string) =>
      ipcRenderer.invoke(IPC.externalModerate, String(source), String(line)),
  },
  upload: {
    open: () => ipcRenderer.send(IPC.uploadOpen),
    onBrowserOpen: (listener: (opened: boolean) => void) => subscribe<boolean>(IPC.uploadBrowserOpen, listener),
    // Plain data only; the main process checks every file again.
    paste: (files: PastedFile[]) => {
      ipcRenderer.send(
        IPC.uploadPaste,
        (Array.isArray(files) ? files : []).map((f) => ({
          name: String(f?.name ?? ''),
          type: String(f?.type ?? ''),
          data: f?.data instanceof Uint8Array ? f.data : new Uint8Array(),
        })),
      );
      return true;
    },
    onLinks: (listener: (urls: string[]) => void) =>
      subscribe<unknown>(IPC.uploadLinks, (urls) => {
        if (Array.isArray(urls)) listener(urls.filter((u): u is string => typeof u === 'string'));
      }),
  },
  skins: {
    list: () => ipcRenderer.invoke(IPC.skinsList),
    save: (id: string, json: string) => ipcRenderer.invoke(IPC.skinsSave, String(id), String(json)),
    remove: async (id: string) => (await ipcRenderer.invoke(IPC.skinsRemove, String(id))) === true,
    exportFile: (fileName: string, json: string) => ipcRenderer.invoke(IPC.skinsExport, String(fileName), String(json)),
    importFile: () => ipcRenderer.invoke(IPC.skinsImport),
    pickImage: (kind: SkinImageKind) => ipcRenderer.invoke(IPC.skinsPickImage, String(kind)),
    onChanged: (listener: () => void) => subscribe<void>(IPC.skinsChanged, () => listener()),
  },
};

contextBridge.exposeInMainWorld('dggDesktop', bridge);
