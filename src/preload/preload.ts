import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC, type DesktopBridge, type HttpRequest, type MenuCommand, type WsEvent } from '../shared/ipc';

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
    loginWithBrowser: () => ipcRenderer.send(IPC.loginBrowser),
    onChanged: (listener: () => void) => subscribe<void>(IPC.authChanged, () => listener()),
  },
  openExternal: (url: string) => ipcRenderer.send(IPC.openExternal, String(url)),
  openDggPage: (url: string) => ipcRenderer.send(IPC.openDggPage, String(url)),
  attention: () => ipcRenderer.send(IPC.attention),
  focusWindow: () => ipcRenderer.send(IPC.focusWindow),
  setUnread: (count: number) => ipcRenderer.send(IPC.setUnread, Number(count)),
  appInfo: () => ipcRenderer.invoke(IPC.appInfo),
  onMenuCommand: (listener: (command: MenuCommand) => void) => subscribe<MenuCommand>(IPC.menuCommand, listener),
};

contextBridge.exposeInMainWorld('dggDesktop', bridge);
