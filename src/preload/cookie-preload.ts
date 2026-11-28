import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/ipc';

contextBridge.exposeInMainWorld(
  'cookieLogin',
  Object.freeze({
    submit: (sid: unknown, rememberme: unknown) =>
      ipcRenderer.invoke(IPC.cookieSubmit, { sid: String(sid ?? ''), rememberme: String(rememberme ?? '') }),
    cancel: () => ipcRenderer.send(IPC.cookieCancel),
    openBrowser: () => ipcRenderer.send(IPC.cookieOpenBrowser),
    submitKey: (key: unknown) => ipcRenderer.invoke(IPC.keySubmit, String(key ?? '')),
    openKeyPage: () => ipcRenderer.send(IPC.keyOpenPage),
  }),
);
