// The upload window: the chosen file host's own page in an app window, in its
// own session (no destiny.gg cookies). When the page uploads a file, the app
// reads the link from the host's upload response (via the window's network
// capture) and hands it to the chat input, then closes the window.

import { BrowserWindow, session, type Session, type WebContents } from 'electron';
import { litterboxExpiry, type LitterboxExpiry, type UploadHost } from '../shared/uploads';
import { extractUploadLinks, isUploadRequest } from './upload-links';

export const UPLOAD_PARTITION = 'persist:uploads';

/** Isolated world for reading page settings (separate from the page's own JS). */
const ISOLATED_WORLD = 1338;
/** Wait this long after the last upload finishes, in case more files follow. */
const SETTLE_MS = 700;

/** Upload windows and their pop-ups (e.g. a host's sign-in); main.ts lets them navigate freely over https. */
export const uploadContents = new Set<number>();

export function setupUploadSession(userAgent: string): Session {
  const ses = session.fromPartition(UPLOAD_PARTITION);
  ses.setUserAgent(userAgent);
  // Hosts copy links to the clipboard; nothing else (camera, location, …) is needed.
  const allowed = new Set(['clipboard-sanitized-write']);
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
  ses.on('will-download', (_e, item) => item.cancel());
  return ses;
}

interface Deps {
  iconPath?: string;
  /** Links from a finished upload, ready for the chat input. */
  onLinks(urls: string[]): void;
}

export interface UploadOptions {
  /** Litterbox: the expiry button to select on its page. */
  litterboxExpiry?: LitterboxExpiry;
}

interface PendingRequest {
  url: string;
  status: number;
}

export class UploadWindow {
  private active: { win: BrowserWindow; host: UploadHost; expiry: LitterboxExpiry } | null = null;

  constructor(private readonly deps: Deps) {}

  get window(): BrowserWindow | null {
    const win = this.active?.win;
    return win && !win.isDestroyed() ? win : null;
  }

  open(host: UploadHost, options: UploadOptions = {}): void {
    const current = this.window;
    const active = this.active;
    const expiry = litterboxExpiry(options.litterboxExpiry);
    if (current && active?.host.id === host.id) {
      if (host.id === 'litterbox' && active.expiry !== expiry) {
        active.expiry = expiry;
        selectLitterboxExpiry(current.webContents, expiry);
      }
      if (current.isMinimized()) current.restore();
      current.show();
      current.focus();
      return;
    }
    current?.close();

    const win = new BrowserWindow({
      width: 900,
      height: 760,
      title: `Upload — ${host.label}`,
      icon: process.platform === 'darwin' ? undefined : this.deps.iconPath,
      backgroundColor: '#1a1a1a',
      autoHideMenuBar: true,
      webPreferences: {
        partition: UPLOAD_PARTITION,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: true,
      },
    });
    const upload = { win, host, expiry };
    this.active = upload;
    win.setMenuBarVisibility(false);
    // Keep our title so the window is recognisable in the taskbar.
    win.on('page-title-updated', (e) => e.preventDefault());
    const id = win.webContents.id;
    uploadContents.add(id);
    win.on('closed', () => {
      uploadContents.delete(id);
      if (this.active === upload) this.active = null;
    });
    this.capture(win, host);
    if (host.id === 'litterbox') {
      win.webContents.on('did-finish-load', () => {
        selectLitterboxExpiry(win.webContents, upload.expiry);
      });
    }
    win.webContents.loadURL(host.url).catch(() => {});
  }

  close(): void {
    this.window?.close();
  }

  /** Watches the page's upload requests and collects the links they return. */
  private capture(win: BrowserWindow, host: UploadHost): void {
    const wc = win.webContents;
    const dbg = wc.debugger;
    try {
      dbg.attach('1.3');
    } catch (err) {
      console.error('Upload window: network capture unavailable:', err);
      return;
    }
    const pending = new Map<string, PendingRequest>();
    const links: string[] = [];
    let busy = 0;
    let timer: NodeJS.Timeout | undefined;

    const settle = () => {
      clearTimeout(timer);
      if (busy > 0 || links.length === 0) return;
      timer = setTimeout(() => {
        if (busy > 0 || links.length === 0 || win.isDestroyed()) return;
        const urls = [...new Set(links.splice(0))];
        this.deps.onLinks(urls);
        win.close();
      }, SETTLE_MS);
    };

    const finish = async (requestId: string, ok: boolean) => {
      const req = pending.get(requestId);
      if (!req) return;
      pending.delete(requestId);
      try {
        if (!ok) return;
        const res = (await dbg.sendCommand('Network.getResponseBody', { requestId })) as {
          body: string;
          base64Encoded: boolean;
        };
        const body = res.base64Encoded ? Buffer.from(res.body, 'base64').toString('utf8') : res.body;
        const appendExt = host.id === 'femboy' ? await femboyAppendsExt(wc) : false;
        links.push(...extractUploadLinks({ host: host.id, url: req.url, status: req.status, body, appendExt }));
      } catch {
        /* body no longer available: nothing to add */
      } finally {
        busy -= 1;
        settle();
      }
    };

    dbg.on('message', (_e, method, params: Record<string, unknown>) => {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      if (method === 'Network.requestWillBeSent') {
        const request = params.request as { url?: string; method?: string } | undefined;
        if (!request?.url || pending.has(requestId)) return;
        if (!isUploadRequest(host.id, request.url, request.method ?? '')) return;
        pending.set(requestId, { url: request.url, status: 0 });
        busy += 1;
        clearTimeout(timer);
      } else if (method === 'Network.responseReceived') {
        const req = pending.get(requestId);
        const response = params.response as { status?: number } | undefined;
        if (req && typeof response?.status === 'number') req.status = response.status;
      } else if (method === 'Network.loadingFinished') {
        void finish(requestId, true);
      } else if (method === 'Network.loadingFailed') {
        void finish(requestId, false);
      }
    });
    dbg.sendCommand('Network.enable').catch((err: unknown) => {
      console.error('Upload window: network capture failed:', err);
    });
  }
}

/** Select the expiry using the host's own buttons. */
function selectLitterboxExpiry(wc: WebContents, expiry: LitterboxExpiry): void {
  if (!wc.getURL().startsWith('https://litterbox.catbox.moe/')) return;
  wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [
    { code: `document.getElementById(${JSON.stringify(expiry)})?.click()` },
  ]).catch(() => {});
}

/** femboy.beauty's "append file extension" setting (kept in the page's localStorage). */
async function femboyAppendsExt(wc: WebContents): Promise<boolean> {
  try {
    const value: unknown = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [
      {
        code: "(() => { try { return JSON.parse(localStorage.getItem('user-settings') || '{}').appendFileExt === true; } catch { return false; } })()",
      },
    ]);
    return value === true;
  } catch {
    return false;
  }
}
