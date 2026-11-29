import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/ipc';

// The "Log in on your phone" window: asks the main process for the QR code
// (an image; the credentials it encodes never reach this page as text).
contextBridge.exposeInMainWorld(
  'phoneLogin',
  Object.freeze({
    code: () => ipcRenderer.invoke(IPC.phoneLoginCode),
  }),
);
