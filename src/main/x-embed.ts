import { BrowserWindow, session, type Session, type WebContents } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

// Chromium treats *.localhost as trustworthy. Electron serves these two assets directly, without DNS or a listener.
const PAGE = 'http://dggr-x-embed.localhost/x-embed.html';
const SCRIPT = 'http://dggr-x-embed.localhost/x-embed.js';
const X_DOMAINS = ['twitter.com', 'x.com', 'twimg.com'];
let isolate: Session | undefined;
const windows = new Set<BrowserWindow>();

function https(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function xResource(raw: string): boolean {
  const url = https(raw);
  return (
    !!url && !url.port && X_DOMAINS.some((domain) => url.hostname === domain || url.hostname.endsWith('.' + domain))
  );
}

function xEmbedSession(): Session {
  if (isolate) return isolate;
  const ses = session.fromPartition('x-embed', { cache: false });
  isolate = ses;
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.on('will-download', (event) => event.preventDefault());
  ses.protocol.handle('http', async (request) => {
    const url = request.url.split('#')[0];
    if (url !== PAGE && url !== SCRIPT) return new Response(null, { status: 404 });
    const name = url === PAGE ? 'x-embed.html' : 'x-embed.js';
    const data = await readFile(path.join(__dirname, 'pages', name));
    return new Response(data, {
      headers: { 'Content-Type': url === PAGE ? 'text/html; charset=utf-8' : 'text/javascript' },
    });
  });
  // This includes redirected requests and requests made by the provider's nested frames.
  ses.webRequest.onBeforeRequest((request, done) => {
    const url = request.url.split('#')[0];
    if (request.resourceType === 'mainFrame') return done({ cancel: url !== PAGE });
    if (request.resourceType === 'script' && url === SCRIPT) return done({});
    if (request.resourceType === 'subFrame' && url === 'about:blank') return done({});
    // X media players can create local blobs for playback and workers. Bind those to the same X origins.
    if (url.startsWith('blob:') && request.resourceType !== 'subFrame')
      return done({ cancel: !xResource(url.slice(5)) });
    done({ cancel: !xResource(url) });
  });
  return ses;
}

/** Give the isolated window its own navigation policy before the app's general window handlers are installed. */
export function guardXEmbed(contents: WebContents, openExternal: (url: string) => Promise<boolean>): boolean {
  if (!isolate || contents.session !== isolate) return false;
  // Chromium reports the target as the user hovers a link or focuses it with the keyboard.
  // Match it to a native click/Enter event so a redirect or scripted popup cannot launch the browser.
  let target = '';
  let activation: { url: string | Promise<string>; until: number } | null = null;
  contents.on('update-target-url', (_event, url) => {
    target = url;
  });
  const activate = (url: string | Promise<string> = target) => {
    activation = { url, until: Date.now() + 1000 };
  };
  contents.on('before-mouse-event', (_event, input) => {
    if (input.type === 'mouseUp' || input.type === 'mouseDown') activate();
  });
  contents.on('input-event', (_event, input) => {
    if (input.type === 'gestureTap') activate();
  });
  contents.on('before-input-event', (_event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Enter' || input.isAutoRepeat) return;
    // Keyboard focus can move independently of the link under the pointer.
    const frame = contents.focusedFrame;
    if (frame)
      activate(
        frame.executeJavaScript("document.activeElement?.closest('a[href]')?.href").then(
          (value) => (typeof value === 'string' ? value : ''),
          () => '',
        ),
      );
  });
  const openClickedLink = async (raw: string) => {
    const click = activation;
    activation = null;
    if (click && click.until >= Date.now() && https(raw) && (await click.url) === raw) void openExternal(raw);
  };
  contents.setWindowOpenHandler(({ url, postBody }) => {
    if (!postBody) void openClickedLink(url);
    return { action: 'deny' };
  });
  contents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && (event.url === 'about:blank' || xResource(event.url))) return;
    event.preventDefault();
    void openClickedLink(event.url);
  });
  contents.on('will-redirect', (event) => {
    if (event.isMainFrame || !xResource(event.url)) event.preventDefault();
  });
  return true;
}

export async function openXPost(parent: BrowserWindow, id: unknown): Promise<boolean> {
  if (typeof id !== 'string' || !/^[0-9]{1,20}$/.test(id)) return false;
  const win = new BrowserWindow({
    parent,
    width: 580,
    height: 680,
    title: 'X post',
    autoHideMenuBar: true,
    webPreferences: {
      session: xEmbedSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
      navigateOnDragDrop: false,
      safeDialogs: true,
    },
  });
  windows.add(win);
  win.setMenu(null);
  win.on('closed', () => windows.delete(win));
  try {
    await win.loadURL(PAGE + '#' + id);
    return true;
  } catch {
    if (!win.isDestroyed()) win.destroy();
    return false;
  }
}
