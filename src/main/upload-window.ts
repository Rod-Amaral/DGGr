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
  /**
   * Files pasted into the message box (paths of DGGr's own temporary copies):
   * handed to the page's file input, so the site uploads them as if picked.
   */
  files?: string[];
  /**
   * Pasted files: upload in the background. The window stays hidden unless the site
   * needs the user (no upload starts in time, a sign-in or consent page, an error).
   */
  quiet?: boolean;
  /** Called once the window is done with `files`: when it closes (the site may still be reading them until then). */
  release?: () => void;
}

/** The page's file input on each host (what its "choose a file" button opens). */
const FILE_INPUT: Record<UploadHost['id'], string> = {
  femboy: 'input#file-input[type=file]',
  imgur: 'input#file-input[type=file]',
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
    host: UploadHost;
    expiry: LitterboxExpiry;
    /** Pasted files still to hand to the page. */
    files: string[];
    /** Lets go of every pasted file this window was given, when it closes. */
    releases: (() => void)[];
    loaded: boolean;
    /** Shows the window if a hidden upload hasn't started in time (cleared once it has). */
    watchdog?: NodeJS.Timeout;
    /**
     * Pasted or dropped files were handed over and their upload hasn't started yet:
     * the window must stay open even if an earlier upload in it just finished.
     */
    awaiting: boolean;
  } | null = null;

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
        void selectLitterboxExpiry(current.webContents, expiry);
      }
      if (options.files?.length) {
        active.files = options.files;
        active.awaiting = true;
        if (options.release) active.releases.push(options.release);
        if (options.quiet && !current.isVisible()) this.watch(current);
        if (active.loaded) void this.handFiles(current, active);
      }
      if (options.quiet) return; // a paste: leave the window as it is (hidden, or where the user put it)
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
      show: !options.quiet,
      webPreferences: {
        partition: UPLOAD_PARTITION,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: true,
        // A hidden (pasted) upload must run like a visible one: Chromium otherwise slows
        // down a hidden page's timers and animation frames, which the sites' upload code uses.
        backgroundThrottling: false,
      },
    });
    const upload = {
      win,
      host,
      expiry,
      files: options.files ?? [],
      releases: options.release ? [options.release] : [],
      loaded: false,
      watchdog: undefined as NodeJS.Timeout | undefined,
      awaiting: !!options.files?.length,
    };
    this.active = upload;
    win.setMenuBarVisibility(false);
    // Keep our title so the window is recognisable in the taskbar.
    win.on('page-title-updated', (e) => e.preventDefault());
    const id = win.webContents.id;
    uploadContents.add(id);
    win.on('closed', () => {
      clearTimeout(upload.watchdog);
      uploadContents.delete(id);
      if (this.active === upload) this.active = null;
      for (const release of upload.releases.splice(0)) release();
    });
    if (options.quiet) this.watch(win);
    this.capture(win, host);
    win.webContents.on('did-finish-load', () => {
      upload.loaded = true;
      void (async () => {
        if (host.id === 'litterbox') await selectLitterboxExpiry(win.webContents, upload.expiry);
        if (upload.files.length) await this.handFiles(win, upload);
      })();
    });
    win.webContents.loadURL(host.url).catch(() => {});
  }

  close(): void {
    this.window?.close();
  }

  /** Shows a hidden upload window: the site needs the user (or something went wrong). */
  private reveal(win: BrowserWindow): void {
    const active = this.active;
    if (active?.win === win) {
      clearTimeout(active.watchdog);
      active.awaiting = false; // the user takes over in the window
    }
    if (win.isDestroyed() || win.isVisible()) return;
    win.show();
    win.focus();
  }

  /** Starts the timer that shows a hidden upload window if no upload begins. */
  private watch(win: BrowserWindow): void {
    const active = this.active;
    if (active?.win !== win) return;
    clearTimeout(active.watchdog);
    active.watchdog = setTimeout(() => this.reveal(win), QUIET_REVEAL_MS);
  }

  /** An upload request started: the hidden window doesn't need to show. */
  private started(win: BrowserWindow): void {
    if (this.active?.win !== win) return;
    clearTimeout(this.active.watchdog);
    this.active.awaiting = false;
  }

  /**
   * Puts the pasted files into the page's file input (as if the user had picked
   * them there), once the page has built it. Only on the host's own page: if it
   * went elsewhere (a sign-in page, another site), the files aren't handed over.
   */
  private async handFiles(win: BrowserWindow, upload: { host: UploadHost; files: string[] }): Promise<void> {
    const files = upload.files;
    const wc = win.webContents;
    const site = new URL(upload.host.url).hostname;
    for (let i = 0; i < FILE_INPUT_TRIES && upload.files === files && !win.isDestroyed(); i++) {
      try {
        const host = new URL(wc.getURL()).hostname;
        if (host === site && wc.debugger.isAttached()) {
          const doc = (await wc.debugger.sendCommand('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } };
          const found = (await wc.debugger.sendCommand('DOM.querySelector', {
            nodeId: doc.root.nodeId,
            selector: FILE_INPUT[upload.host.id],
          })) as { nodeId: number };
          if (found.nodeId) {
            await wc.debugger.sendCommand('DOM.setFileInputFiles', { files, nodeId: found.nodeId });
            upload.files = [];
            return;
          }
        }
      } catch {
        /* page still loading or navigating: try again */
      }
      await new Promise((resolve) => setTimeout(resolve, FILE_INPUT_EVERY_MS));
    }
    // The page never offered its file input here (another page, a sign-in, a change on the site).
    if (upload.files === files && !win.isDestroyed()) this.reveal(win);
  }

  /** Watches the page's upload requests and collects the links they return. */
  private capture(win: BrowserWindow, host: UploadHost): void {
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
    let timer: NodeJS.Timeout | undefined;

    const settle = () => {
      clearTimeout(timer);
      if (busy > 0 || links.length === 0) return;
      timer = setTimeout(() => {
        if (busy > 0 || links.length === 0 || win.isDestroyed()) return;
        const urls = [...new Set(links.splice(0))];
        this.deps.onLinks(urls);
        // More files were just pasted or dropped into this window: it closes after their upload instead.
        if (this.active?.win === win && this.active.awaiting) return;
        win.close();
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
        const appendExt = host.id === 'femboy' ? await femboyAppendsExt(wc) : false;
        const got = extractUploadLinks({ host: host.id, url: req.url, status: req.status, body, appendExt });
        found = got.length;
        links.push(...got);
      } catch {
        /* body no longer available: nothing to add */
      } finally {
        busy -= 1;
        // A failed upload in a hidden window: show the site, with its own error.
        if (found === 0) this.reveal(win);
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
