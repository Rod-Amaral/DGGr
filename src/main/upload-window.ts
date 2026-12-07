// The upload window: the chosen file host's own page in an app window, in its
// own session (no destiny.gg cookies). When the page uploads a file, the app
// reads the link from the host's upload response (via the window's network
// capture) and hands it to the chat input, then closes the window.

import { BrowserWindow, session, type Session, type WebContents } from 'electron';
import { litterboxExpiry, type InAppUploadHost, type LitterboxExpiry } from '../shared/uploads';
import type { PastedCopies } from './paste-upload';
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
  // Upload windows share this session. Recheck the destination on every hop, including redirects.
  ses.webRequest.onBeforeSendHeaders(({ url, method, requestHeaders }, callback) => {
    const header = Object.keys(requestHeaders).find((key) => key.toLowerCase() === 'user-agent') ?? 'User-Agent';
    if (isUploadRequest('litterbox', url, method)) requestHeaders[header] = 'DGGr';
    else if (requestHeaders[header] === 'DGGr') requestHeaders[header] = userAgent;
    callback({ requestHeaders });
  });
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

/** The page's file input on each host (what its "choose a file" button opens). */
const FILE_INPUT: Record<InAppUploadHost['id'], string> = {
  femboy: 'input#file-input[type=file]',
  litterbox: 'input[type=file]',
};
/** How long to wait for the page to show its file input (sites build it with JS). */
const FILE_INPUT_TRIES = 30;
const FILE_INPUT_EVERY_MS = 500;
/** A hidden (pasted) upload that hasn't started by then shows its window: the site needs the user. */
const QUIET_REVEAL_MS = 15_000;

interface PendingRequest {
  url: string;
  status: number;
}

export class UploadWindow {
  private active: {
    win: BrowserWindow;
    host: InAppUploadHost;
    expiry: LitterboxExpiry;
    /** Shows the window if a hidden upload hasn't started in time. */
    watchdog?: NodeJS.Timeout;
  } | null = null;
  private batchStarted = false;

  /** A batch owns one window and its temporary copies. An instance without a batch is reusable. */
  constructor(
    private readonly deps: Deps,
    private readonly batch?: PastedCopies,
  ) {}

  get window(): BrowserWindow | null {
    const win = this.active?.win;
    return win && !win.isDestroyed() ? win : null;
  }

  open(host: InAppUploadHost, options: UploadOptions = {}): void {
    if (this.batchStarted) return;
    this.batchStarted = this.batch !== undefined;

    const current = this.window;
    const active = this.active;
    const expiry = litterboxExpiry(options.litterboxExpiry);
    if (current && active?.host.id === host.id) {
      if (host.id === 'litterbox' && active.expiry !== expiry) {
        active.expiry = expiry;
        void selectLitterboxExpiry(current.webContents, expiry);
      }
      if (current.isMinimized()) current.restore();
      current.show();
      current.focus();
      return;
    }
    // A host switch replaces the old manual window even if its page blocks an ordinary close.
    current?.destroy();

    const batch = this.batch;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      batch?.release();
    };

    let win: BrowserWindow | undefined;
    try {
      win = new BrowserWindow({
        width: 900,
        height: 760,
        title: `Upload — ${host.label}`,
        icon: process.platform === 'darwin' ? undefined : this.deps.iconPath,
        backgroundColor: '#1a1a1a',
        autoHideMenuBar: true,
        show: !batch,
        webPreferences: {
          partition: UPLOAD_PARTITION,
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          webviewTag: false,
          spellcheck: true,
          // A hidden upload needs the site's timers and animation frames to run normally.
          backgroundThrottling: false,
        },
      });
      this.setupWindow(win, host, expiry, release);
    } catch (err) {
      try {
        if (win && !win.isDestroyed()) win.destroy();
      } finally {
        release();
      }
      throw err;
    }
  }

  private setupWindow(win: BrowserWindow, host: InAppUploadHost, expiry: LitterboxExpiry, release: () => void): void {
    const upload = { win, host, expiry, watchdog: undefined as NodeJS.Timeout | undefined };
    this.active = upload;
    const id = win.webContents.id;
    win.once('closed', () => {
      clearTimeout(upload.watchdog);
      uploadContents.delete(id);
      if (this.active === upload) this.active = null;
      release();
    });
    uploadContents.add(id);
    win.setMenuBarVisibility(false);
    // Keep our title so the window is recognisable in the taskbar.
    win.on('page-title-updated', (e) => e.preventDefault());
    if (this.batch) upload.watchdog = setTimeout(() => this.reveal(win), QUIET_REVEAL_MS);
    this.capture(win, host);

    if (this.batch) {
      const files = this.batch.paths;
      let handingFiles = false;
      let filesHanded = false;
      win.webContents.on('did-finish-load', () => {
        if (filesHanded || handingFiles || win.isDestroyed()) return;
        handingFiles = true;
        void (async () => {
          try {
            filesHanded = await this.handFiles(win, host, upload.expiry, files);
          } finally {
            handingFiles = false;
          }
        })();
      });
    } else if (host.id === 'litterbox') {
      win.webContents.on('did-finish-load', () => void selectLitterboxExpiry(win.webContents, upload.expiry));
    }
    win.webContents.loadURL(host.url).catch(() => {});
  }

  close(): void {
    this.window?.close();
  }

  /** Shows a hidden upload window: the site needs the user (or something went wrong). */
  private reveal(win: BrowserWindow): void {
    if (this.active?.win === win) clearTimeout(this.active.watchdog);
    if (win.isDestroyed() || win.isVisible()) return;
    win.show();
    win.focus();
  }

  /** An upload request started: the hidden window doesn't need to show. */
  private started(win: BrowserWindow): void {
    if (this.active?.win !== win) return;
    clearTimeout(this.active.watchdog);
  }

  /**
   * Puts the pasted files into the page's file input (as if the user had picked
   * them there), once the page has built it. Only on the host's own page: if it
   * went elsewhere (a sign-in page, another site), the files aren't handed over.
   */
  private async handFiles(
    win: BrowserWindow,
    host: InAppUploadHost,
    expiry: LitterboxExpiry,
    files: string[],
  ): Promise<boolean> {
    const wc = win.webContents;
    const origin = new URL(host.url).origin;
    const isHostPage = () => wc.getURL().startsWith(`${origin}/`);
    for (let i = 0; i < FILE_INPUT_TRIES && !win.isDestroyed(); i++) {
      try {
        if (isHostPage() && wc.debugger.isAttached()) {
          const doc = (await wc.debugger.sendCommand('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } };
          const found = (await wc.debugger.sendCommand('DOM.querySelector', {
            nodeId: doc.root.nodeId,
            selector: FILE_INPUT[host.id],
          })) as { nodeId: number };
          if (found.nodeId && !win.isDestroyed() && isHostPage()) {
            // The input can appear after a login or consent page, so choose the batch's expiry here.
            if (host.id === 'litterbox') await selectLitterboxExpiry(wc, expiry);
            if (!win.isDestroyed() && isHostPage()) {
              await wc.debugger.sendCommand('DOM.setFileInputFiles', { files, nodeId: found.nodeId });
              return true;
            }
          }
        }
      } catch {
        /* page still loading or navigating: try again */
      }
      await new Promise((resolve) => setTimeout(resolve, FILE_INPUT_EVERY_MS));
    }
    // The site never made the upload controls available (e.g. it's on a sign-in page).
    if (!win.isDestroyed()) this.reveal(win);
    return false;
  }

  /** Watches the page's upload requests and collects the links they return. */
  private capture(win: BrowserWindow, host: InAppUploadHost): void {
    const wc = win.webContents;
    const dbg = wc.debugger;
    try {
      dbg.attach('1.3');
    } catch (err) {
      console.error('Upload window: network capture unavailable:', err);
      this.reveal(win);
      return;
    }
    const pending = new Map<string, PendingRequest>();
    const links: string[] = [];
    let busy = 0;
    let hadFailure = false;
    let receivedLinks = 0;
    let timer: NodeJS.Timeout | undefined;
    win.once('closed', () => clearTimeout(timer));

    const settle = () => {
      clearTimeout(timer);
      if (busy > 0 || win.isDestroyed()) return;
      timer = setTimeout(() => {
        if (busy > 0 || win.isDestroyed()) return;
        const urls = [...new Set(links.splice(0))];
        if (!urls.length) return;
        this.deps.onLinks(urls);
        // A pasted batch can still have outstanding files when the site handles them one at a time.
        const complete = this.batch ? receivedLinks >= this.batch.paths.length : !hadFailure;
        if (complete) win.close();
        else if (this.batch && this.active?.win === win && !win.isVisible()) {
          this.active.watchdog = setTimeout(() => this.reveal(win), QUIET_REVEAL_MS);
        }
      }, SETTLE_MS);
    };

    const finish = async (requestId: string, ok: boolean) => {
      const req = pending.get(requestId);
      if (!req) return;
      pending.delete(requestId);
      let found = 0;
      try {
        if (!ok) return;
        const res = (await dbg.sendCommand('Network.getResponseBody', { requestId })) as {
          body: string;
          base64Encoded: boolean;
        };
        const body = res.base64Encoded ? Buffer.from(res.body, 'base64').toString('utf8') : res.body;
        const appendExt = host.id === 'femboy' ? await kappalolAppendsExt(wc) : false;
        const got = extractUploadLinks({ host: host.id, url: req.url, status: req.status, body, appendExt });
        found = got.length;
        receivedLinks += found;
        links.push(...got);
      } catch {
        /* body no longer available: nothing to add */
      } finally {
        busy -= 1;
        // A failed upload in a hidden window: show the site, with its own error.
        if (found === 0) {
          hadFailure = true;
          this.reveal(win);
        }
        settle();
      }
    };

    dbg.on('message', (_e, method, params: Record<string, unknown>) => {
      const requestId = typeof params.requestId === 'string' ? params.requestId : '';
      if (method === 'Network.requestWillBeSent') {
        const request = params.request as { url?: string; method?: string } | undefined;
        if (!request?.url || pending.has(requestId)) return;
        if (!isUploadRequest(host.id, request.url, request.method ?? '')) return;
        // A retry can start before the previous idle timer fired.
        if (busy === 0) hadFailure = false;
        pending.set(requestId, { url: request.url, status: 0 });
        this.started(win);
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
async function selectLitterboxExpiry(wc: WebContents, expiry: LitterboxExpiry): Promise<void> {
  if (!wc.getURL().startsWith('https://litterbox.catbox.moe/')) return;
  await wc
    .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [
      { code: `document.getElementById(${JSON.stringify(expiry)})?.click()` },
    ])
    .catch(() => {});
}

/** kappalol.com's "append file extension" setting (kept in the page's localStorage). */
async function kappalolAppendsExt(wc: WebContents): Promise<boolean> {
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
