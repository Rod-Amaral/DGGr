import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  powerMonitor,
  protocol,
  screen,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type Session,
  type WebContents,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  IPC,
  type AppPrefKey,
  type AppPrefs,
  type ClientConfig,
  type DesktopNotification,
  type MenuCommand,
  type WsEvent,
} from '../shared/ipc';
import { Background, canStartAtLogin, ensureWindowsShortcut, launchedHidden, setStartAtLogin } from './background';
import { showWindowWhenReady } from './window-startup';
import { DEFAULT_CONFIG, parseClientConfig } from './client-config';
import { chatCookieHeader, KEY_COOKIE, savedLogin, SESSION_COOKIES } from './auth-cookies';
import { DggSocket } from './dgg-socket';
import { FEEDBACK_NOTE } from '../shared/feedback';
import { encodePhoneLogin, PHONE_LOGIN_TTL_MS, type PhoneLogin } from '../shared/phone-login';
import qrcode from 'qrcode-generator';
import {
  DEFAULT_LITTERBOX_EXPIRY,
  DEFAULT_UPLOAD_HOST,
  litterboxExpiry,
  LITTERBOX_EXPIRIES,
  UPLOAD_HOSTS,
  uploadHost,
  type LitterboxExpiry,
  type UploadHostId,
} from '../shared/uploads';
import { setupUploadSession, UPLOAD_PARTITION, uploadContents, UploadWindow } from './upload-window';
import { isPlausibleLoginKey, LOGIN_KEY_COOKIE, LOGIN_KEY_PAGE, verifyLoginKey } from './login-key';
import { DGG_ORIGIN, isDggHost, proxyRequest } from './http-proxy';
import { exportSkinFile, importSkinFile, pickSkinImage, SkinStore } from './skin-store';
import { SKIN_ID_RE } from '../shared/skin-files';
import { isReleaseTag } from '../renderer/core/releases';
import { PORTABLE_FAILURE_ARG } from './portable-worker';
import { createDesktopInstaller } from './desktop-release';
import { installTarUpdate, tarAppArchiveIsFile } from './tar-update';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const CHAT_PATH = '/embed/chat';
const LOGIN_URL = `${DGG_ORIGIN}/login?follow=${encodeURIComponent(CHAT_PATH)}`;
/** Login page opened in the user's default browser (lands on their profile). */
const BROWSER_LOGIN_URL = `${DGG_ORIGIN}/login?follow=${encodeURIComponent('/profile')}`;
const PARTITION = 'persist:dgg';
const APP_ID = 'dggr.desktop.app';
const APP_SCHEME = 'app';
const APP_HOST = 'chat';
const APP_URL = `${APP_SCHEME}://${APP_HOST}/index.html`;
const ROOT = __dirname; // dist-app/
const RENDERER_DIR = path.join(ROOT, 'renderer');
const ICON_PATH = path.join(ROOT, 'icon.png');
let releaseInstaller: ReturnType<typeof createDesktopInstaller> | null = null;

/** destiny.gg pages that need the logged-in session open in an app window. */
const IN_APP_DGG_PATHS = ['/profile', '/subscribe', '/donate', '/register'];
/** destiny.gg paths that belong to the login / sign-up flow. */
const AUTH_DGG_PATHS = ['/login', '/auth', '/oauth', '/register', '/impersonate'];

// ---------------------------------------------------------------------------
// Process setup
// ---------------------------------------------------------------------------

if (process.env.DGG_SELFTEST && process.env.DGG_SELFTEST_PROFILE) {
  app.setPath('userData', process.env.DGG_SELFTEST_PROFILE);
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false, stream: true },
  },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

// ---------------------------------------------------------------------------
// Persistent window settings
// ---------------------------------------------------------------------------

interface WindowSettings {
  bounds: { x?: number; y?: number; width: number; height: number };
  maximized: boolean;
  alwaysOnTop: boolean;
  hideMenuBar: boolean;
  zoomFactor: number;
  // App preferences (see AppPrefs in shared/ipc.ts)
  closeToTray: boolean;
  startAtLogin: boolean;
  notifyMentions: boolean;
  notifyWhispers: boolean;
  notifyMentionsTaggedOnly: boolean;
  notifyWhispersTaggedOnly: boolean;
  /** The "still running in the tray" hint was shown once. */
  trayHintShown: boolean;
  uploadHost: UploadHostId;
  litterboxExpiry: LitterboxExpiry;
  /** Skin in use (its id; the renderer falls back to Default if it's gone). */
  skin: string;
  /** Emotes in chat as text (AppPrefs.emotesAsText). */
  emotesAsText: boolean;
  /** Release tag the "new version" pop-up was last shown for (AppPrefs.releaseNotified). */
  releaseNotified: string;
}

const DEFAULT_SETTINGS: WindowSettings = {
  bounds: { width: 440, height: 860 },
  maximized: false,
  alwaysOnTop: false,
  hideMenuBar: false,
  zoomFactor: 1,
  closeToTray: true,
  startAtLogin: false,
  notifyMentions: true,
  notifyWhispers: true,
  notifyMentionsTaggedOnly: false,
  notifyWhispersTaggedOnly: false,
  trayHintShown: false,
  uploadHost: DEFAULT_UPLOAD_HOST,
  litterboxExpiry: DEFAULT_LITTERBOX_EXPIRY,
  skin: 'default',
  emotesAsText: false,
  releaseNotified: '',
};

let settings: WindowSettings = { ...DEFAULT_SETTINGS };
let settingsPath = '';
let saveTimer: NodeJS.Timeout | undefined;

function loadSettings(): void {
  settingsPath = path.join(app.getPath('userData'), 'window-settings.json');
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    if (raw && typeof raw === 'object') settings = { ...DEFAULT_SETTINGS, ...(raw as Partial<WindowSettings>) };
    settings.uploadHost = uploadHost(settings.uploadHost).id;
    settings.litterboxExpiry = litterboxExpiry(settings.litterboxExpiry);
    if (typeof settings.skin !== 'string' || !SKIN_ID_RE.test(settings.skin)) settings.skin = DEFAULT_SETTINGS.skin;
    if (typeof settings.emotesAsText !== 'boolean') settings.emotesAsText = DEFAULT_SETTINGS.emotesAsText;
    if (!isReleaseTag(settings.releaseNotified)) settings.releaseNotified = DEFAULT_SETTINGS.releaseNotified;
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }
  if (!(settings.zoomFactor >= 0.5 && settings.zoomFactor <= 3)) settings.zoomFactor = 1;
}

function saveSettingsNow(): void {
  clearTimeout(saveTimer);
  if (!settingsPath) return;
  try {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(`${settingsPath}.tmp`, JSON.stringify(settings, null, 2));
    fs.renameSync(`${settingsPath}.tmp`, settingsPath);
  } catch (err) {
    console.error('Failed to save settings:', err);
  }
}

/** Debounced save, for values that change continuously (window bounds, zoom). */
function saveSettings(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveSettingsNow, 500);
}

/**
 * Writes everything the user may have changed to disk now: app prefs, and the
 * sessions' cookies and storage (chat settings live in the app session's
 * localStorage, upload sites keep their own state). Used on quit, logoff and
 * shutdown, so nothing depends on a timer that may never fire.
 */
function persistAll(): void {
  saveSettingsNow();
  for (const ses of [session.defaultSession, dggSession, session.fromPartition(UPLOAD_PARTITION)]) {
    if (!ses) continue;
    ses.flushStorageData();
    ses.cookies.flushStore().catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// URL helpers
// ---------------------------------------------------------------------------

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function isDggUrl(raw: string | URL): boolean {
  const u = typeof raw === 'string' ? parseUrl(raw) : raw;
  return !!u && u.protocol === 'https:' && isDggHost(u.hostname);
}

function isAppUrl(raw: string): boolean {
  const u = parseUrl(raw);
  return !!u && u.protocol === `${APP_SCHEME}:` && u.hostname === APP_HOST;
}

function pathStartsWith(pathname: string, prefixes: string[]): boolean {
  const p = pathname.toLowerCase();
  return prefixes.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}

export const hooks = {
  openExternal: (url: string): Promise<void> | void => shell.openExternal(url),
  messageBox: (win: BrowserWindow, options: Electron.MessageBoxOptions): Promise<Electron.MessageBoxReturnValue> =>
    dialog.showMessageBox(win, options),
};

function openExternalSafe(raw: string): void {
  const u = parseUrl(raw);
  if (!u) return;
  if (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:') {
    Promise.resolve(hooks.openExternal(u.toString())).catch((err) => console.error('openExternal failed:', err));
  }
}

/** Strip Electron/app tokens so sites and OAuth providers see regular Chrome. */
function makeUserAgent(ua: string): string {
  const m = ua.match(
    /^(Mozilla\/5\.0 \([^)]*\) AppleWebKit\/[\d.]+ \(KHTML, like Gecko\)).*?Chrome\/(\d+)[\d.]*.*?(Safari\/[\d.]+)/,
  );
  if (!m) return ua.replace(/\sElectron\/\S+/g, '');
  return `${m[1]} Chrome/${m[2]}.0.0.0 ${m[3]}`;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let mainWindow: BrowserWindow | null = null;
let loginWindow: BrowserWindow | null = null;
let cookieWindow: BrowserWindow | null = null;
let dggSession: Session;
let userAgent = '';
let unreadCount = 0;
/** Set once the user really quits, so closing the window stops hiding it. */
let quitting = false;
let background: Background;
const loginFlow = new Map<number, boolean>();

const socket = new DggSocket(
  (event: WsEvent) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.wsEvent, event);
  },
  async () => chatCookieHeader(await dggSession.cookies.get({ url: 'https://chat.destiny.gg/ws' })),
  () => userAgent,
);

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

function setupDggSession(): void {
  dggSession = session.fromPartition(PARTITION);
  userAgent = makeUserAgent(dggSession.getUserAgent());
  dggSession.setUserAgent(userAgent);
  app.userAgentFallback = userAgent;

  const major = (process.versions.chrome || '0').split('.')[0];
  const brands = `"Chromium";v="${major}", "Google Chrome";v="${major}", "Not_A Brand";v="99"`;
  dggSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = details.requestHeaders;
    for (const key of Object.keys(headers)) {
      const lower = key.toLowerCase();
      if (lower === 'sec-ch-ua') headers[key] = brands;
      else if (lower === 'sec-ch-ua-full-version-list') delete headers[key];
    }
    callback({ requestHeaders: headers });
  });

  const allowed = new Set(['notifications', 'clipboard-sanitized-write', 'fullscreen']);
  dggSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    callback(allowed.has(permission) && isDggUrl(details?.requestingUrl ?? ''));
  });
  dggSession.setPermissionCheckHandler((_wc, permission, origin) => allowed.has(permission) && isDggUrl(origin ?? ''));
  dggSession.on('will-download', (_e, item) => item.cancel());
}

function setupAppSession(): void {
  const ses = session.defaultSession;
  ses.setUserAgent(userAgent);
  ses.protocol.handle(APP_SCHEME, async (request) => {
    const url = parseUrl(request.url);
    if (!url || url.hostname !== APP_HOST) return new Response('Not found', { status: 404 });
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.normalize(path.join(RENDERER_DIR, rel));
    if (!file.startsWith(RENDERER_DIR + path.sep)) return new Response('Forbidden', { status: 403 });
    try {
      const data = await fs.promises.readFile(file);
      return new Response(data, { headers: { 'Content-Type': contentType(file), 'Cache-Control': 'no-cache' } });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });

  const allowed = new Set(['notifications', 'clipboard-sanitized-write']);
  ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
    callback(allowed.has(permission) && isAppUrl(details?.requestingUrl ?? ''));
  });
  ses.setPermissionCheckHandler((_wc, permission, origin) => allowed.has(permission) && isAppUrl(origin ?? ''));
  ses.on('will-download', (_e, item) => item.cancel());
}

function contentType(file: string): string {
  switch (path.extname(file).toLowerCase()) {
    case '.html':
      return 'text/html; charset=utf-8';
    case '.js':
      return 'text/javascript; charset=utf-8';
    case '.css':
      return 'text/css; charset=utf-8';
    case '.svg':
      return 'image/svg+xml';
    case '.png':
      return 'image/png';
    case '.json':
      return 'application/json';
    case '.woff2':
      return 'font/woff2';
    default:
      return 'application/octet-stream';
  }
}

// ---------------------------------------------------------------------------
// Navigation guards (every webContents)
// ---------------------------------------------------------------------------

function allowLoginNavigation(contents: WebContents, raw: string): boolean {
  const u = parseUrl(raw);
  if (!u || u.protocol !== 'https:') return false;
  if (isDggUrl(u)) return true;
  return loginFlow.get(contents.id) === true;
}

function handleWindowOpen(raw: string): void {
  const u = parseUrl(raw);
  if (!u) return;
  if (isDggUrl(u) && pathStartsWith(u.pathname, IN_APP_DGG_PATHS)) {
    openDggPageWindow(u.toString());
    return;
  }
  openExternalSafe(u.toString());
}

app.on('web-contents-created', (_event, contents) => {
  const contentsId = contents.id;
  contents.on('will-attach-webview', (event) => event.preventDefault());

  contents.setWindowOpenHandler(({ url }) => {
    const u = parseUrl(url);
    // Upload windows are a small browser for the file host: its pop-ups (e.g. a
    // sign-in) open as app windows in the same session; anything else goes out.
    if (uploadContents.has(contents.id)) {
      if (url === 'about:blank' || u?.protocol === 'https:') {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 600,
            height: 720,
            autoHideMenuBar: true,
            icon: process.platform === 'darwin' ? undefined : ICON_PATH,
            webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false },
          },
        };
      }
      openExternalSafe(url);
      return { action: 'deny' };
    }
    const isPopupLogin =
      loginFlow.get(contents.id) === true &&
      (url === 'about:blank' || (!!u && u.protocol === 'https:' && !isDggUrl(u)));
    if (isPopupLogin) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 720,
          autoHideMenuBar: true,
          icon: process.platform === 'darwin' ? undefined : ICON_PATH,
          webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false },
        },
      };
    }
    handleWindowOpen(url);
    return { action: 'deny' };
  });

  contents.on('did-create-window', (child) => {
    if (loginFlow.get(contents.id) === true) loginFlow.set(child.webContents.id, true);
    if (uploadContents.has(contents.id)) {
      const childId = child.webContents.id;
      uploadContents.add(childId);
      child.on('closed', () => uploadContents.delete(childId));
    }
    child.setMenuBarVisibility(false);
  });

  contents.on('will-navigate', (event) => {
    const url = event.url;
    if (mainWindow && contents === mainWindow.webContents) {
      // The chat UI never navigates; links go to the browser.
      event.preventDefault();
      openExternalSafe(url);
      return;
    }
    if (uploadContents.has(contents.id)) {
      // The file host's site, sign-in pages, etc.: any https page, never app:// or file:.
      if (parseUrl(url)?.protocol !== 'https:') {
        event.preventDefault();
        openExternalSafe(url);
      }
      return;
    }
    if (isAppUrl(url) || !allowLoginNavigation(contents, url)) {
      event.preventDefault();
      openExternalSafe(url);
    }
  });

  contents.on('will-frame-navigate', (event) => {
    if (event.isMainFrame) return;
    const u = parseUrl(event.url);
    if (u && !['https:', 'http:', 'about:', 'data:', 'blob:'].includes(u.protocol)) event.preventDefault();
  });

  contents.on('destroyed', () => loginFlow.delete(contentsId));
  contents.on('context-menu', (_e, params) => {
    if (contents.getType() === 'window') showContextMenu(contents, params);
  });
});

// ---------------------------------------------------------------------------
// Context menu
// ---------------------------------------------------------------------------

function showContextMenu(contents: WebContents, params: Electron.ContextMenuParams): void {
  const template: MenuItemConstructorOptions[] = [];
  const win = BrowserWindow.fromWebContents(contents);

  if (params.misspelledWord) {
    for (const suggestion of params.dictionarySuggestions.slice(0, 6)) {
      template.push({ label: suggestion, click: () => contents.replaceMisspelling(suggestion) });
    }
    if (params.dictionarySuggestions.length === 0) template.push({ label: 'No suggestions', enabled: false });
    template.push({
      label: 'Add to Dictionary',
      click: () => contents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
    });
    template.push({ type: 'separator' });
  }
  if (params.linkURL && /^(https?|mailto):/i.test(params.linkURL)) {
    const link = params.linkURL;
    template.push({ label: 'Open Link in Browser', click: () => openExternalSafe(link) });
    template.push({ label: 'Copy Link Address', click: () => clipboard.writeText(link) });
    template.push({ type: 'separator' });
  }
  if (params.mediaType === 'image' && /^https?:/i.test(params.srcURL)) {
    const src = params.srcURL;
    template.push({ label: 'Copy Image', click: () => contents.copyImageAt(params.x, params.y) });
    template.push({ label: 'Copy Image Address', click: () => clipboard.writeText(src) });
    template.push({ label: 'Open Image in Browser', click: () => openExternalSafe(src) });
    template.push({ type: 'separator' });
  }
  const f = params.editFlags;
  if (params.isEditable) {
    template.push(
      { label: 'Undo', role: 'undo', enabled: f.canUndo },
      { label: 'Redo', role: 'redo', enabled: f.canRedo },
      { type: 'separator' },
      { label: 'Cut', role: 'cut', enabled: f.canCut },
      { label: 'Copy', role: 'copy', enabled: f.canCopy },
      { label: 'Paste', role: 'paste', enabled: f.canPaste },
      { label: 'Paste as Plain Text', role: 'pasteAndMatchStyle', enabled: f.canPaste },
      { label: 'Select All', role: 'selectAll', enabled: f.canSelectAll },
    );
  } else if (params.selectionText && params.selectionText.trim()) {
    template.push({ label: 'Copy', role: 'copy', enabled: f.canCopy });
  }
  if (!app.isPackaged) {
    if (template.length && template[template.length - 1]!.type !== 'separator') template.push({ type: 'separator' });
    template.push({ label: 'Inspect Element', click: () => contents.inspectElement(params.x, params.y) });
  }
  while (template.length && template[template.length - 1]!.type === 'separator') template.pop();
  if (template.length === 0) return;
  Menu.buildFromTemplate(template).popup(win ? { window: win } : {});
}

// ---------------------------------------------------------------------------
// Main window
// ---------------------------------------------------------------------------

function boundsVisible(b: WindowSettings['bounds']): boolean {
  if (typeof b.x !== 'number' || typeof b.y !== 'number') return false;
  const { x, y } = b;
  return screen.getAllDisplays().some(({ workArea: a }) => {
    const ox = Math.min(x + b.width, a.x + a.width) - Math.max(x, a.x);
    const oy = Math.min(y + b.height, a.y + a.height) - Math.max(y, a.y);
    return ox >= 100 && oy >= 50;
  });
}

function createMainWindow(startHidden = false): void {
  const saved = settings.bounds;
  const width = Math.max(320, Number(saved.width) || DEFAULT_SETTINGS.bounds.width);
  const height = Math.max(400, Number(saved.height) || DEFAULT_SETTINGS.bounds.height);
  const position = boundsVisible({ ...saved, width, height }) ? { x: saved.x, y: saved.y } : {};

  mainWindow = new BrowserWindow({
    width,
    height,
    ...position,
    minWidth: 300,
    minHeight: 360,
    title: 'DGGr',
    icon: process.platform === 'darwin' ? undefined : ICON_PATH,
    backgroundColor: '#111214',
    show: false,
    alwaysOnTop: settings.alwaysOnTop,
    autoHideMenuBar: settings.hideMenuBar,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: true,
      backgroundThrottling: false,
    },
  });
  const win = mainWindow;
  if (settings.hideMenuBar) win.setMenuBarVisibility(false);
  if (settings.maximized) win.maximize();

  if (!startHidden) showWindowWhenReady(win);

  const rememberBounds = () => {
    if (win.isDestroyed()) return;
    settings.maximized = win.isMaximized();
    if (!settings.maximized && !win.isMinimized() && !win.isFullScreen()) settings.bounds = win.getBounds();
    saveSettings();
  };
  win.on('resize', rememberBounds);
  win.on('move', rememberBounds);
  win.on('close', (event) => {
    rememberBounds();
    saveSettingsNow();
    // Closing hides the window; the chat keeps running in the tray.
    if (!quitting && settings.closeToTray && background?.tray) {
      event.preventDefault();
      win.hide();
      showTrayHintOnce();
    }
  });
  // Windows log-off / shutdown must not be blocked by close-to-tray.
  win.on('session-end', () => {
    // Windows logoff/shutdown can end the process without before-quit.
    quitting = true;
    persistAll();
  });
  win.on('closed', () => {
    mainWindow = null;
    socket.disconnect();
  });
  win.on('focus', () => {
    win.flashFrame(false);
    background?.seen();
  });

  const wc = win.webContents;
  // With backgroundThrottling off, the renderer sees a visible page even in the tray.
  let awaitingReturn = startHidden;
  const hidden = () => {
    awaitingReturn = true;
  };
  const shown = () => {
    if (!awaitingReturn || !win.isVisible() || win.isMinimized()) return;
    awaitingReturn = false;
    wc.send(IPC.windowShown);
  };
  win.on('hide', hidden);
  win.on('minimize', hidden);
  win.on('show', shown);
  win.on('restore', shown);
  wc.on('did-finish-load', () => wc.setZoomFactor(settings.zoomFactor));
  wc.on('zoom-changed', (_e, direction) => setZoom(settings.zoomFactor + (direction === 'in' ? 0.1 : -0.1)));
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const mod = process.platform === 'darwin' ? input.meta : input.control;
    if (mod && !input.alt && input.key === '+') {
      event.preventDefault();
      setZoom(settings.zoomFactor + 0.1);
    }
  });
  wc.on('render-process-gone', (_e, details) => {
    if (details.reason !== 'clean-exit') setTimeout(() => !win.isDestroyed() && wc.reload(), 1000);
  });

  wc.loadURL(APP_URL).catch(() => {});
}

function focusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

/** Tray click: hide the window if it's in front, otherwise bring it back. */
function toggleMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused()) {
    mainWindow.hide();
  } else {
    focusMainWindow();
  }
}

function quitApp(): void {
  quitting = true;
  app.quit();
}

function showTrayHintOnce(): void {
  if (settings.trayHintShown) return;
  settings.trayHintShown = true;
  saveSettings();
  background.notifier(
    {
      title: 'DGGr is still running',
      body: "You'll still get a notification when someone mentions you. Use the tray icon to open or quit the app.",
    },
    () => focusMainWindow(),
  );
}

function appPrefs(): AppPrefs {
  return {
    closeToTray: settings.closeToTray,
    startAtLogin: settings.startAtLogin,
    notifyMentions: settings.notifyMentions,
    notifyWhispers: settings.notifyWhispers,
    notifyMentionsTaggedOnly: settings.notifyMentionsTaggedOnly,
    notifyWhispersTaggedOnly: settings.notifyWhispersTaggedOnly,
    canStartAtLogin: canStartAtLogin(),
    uploadHost: settings.uploadHost,
    litterboxExpiry: settings.litterboxExpiry,
    skin: settings.skin,
    emotesAsText: settings.emotesAsText,
    releaseNotified: settings.releaseNotified,
  };
}

const PREF_KEYS: readonly AppPrefKey[] = [
  'closeToTray',
  'startAtLogin',
  'notifyMentions',
  'notifyWhispers',
  'notifyMentionsTaggedOnly',
  'notifyWhispersTaggedOnly',
  'emotesAsText',
];

function setPref(key: AppPrefKey, value: boolean): void {
  if (!PREF_KEYS.includes(key) || typeof value !== 'boolean') return;
  if (key === 'startAtLogin') {
    if (!canStartAtLogin()) return;
    try {
      setStartAtLogin(value);
    } catch (err) {
      console.error('Could not change start at login:', err);
      return;
    }
  }
  settings[key] = value;
  saveSettingsNow(); // a user preference: on disk right away, so it survives any kind of exit
  buildMenu();
  background.refresh();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.prefsChanged, appPrefs());
}

function setUploadHost(id: unknown): void {
  const host = UPLOAD_HOSTS.find((h) => h.id === id);
  if (!host || host.id === settings.uploadHost) return;
  settings.uploadHost = host.id;
  saveSettingsNow(); // a user preference: on disk right away, so it survives any kind of exit
  buildMenu();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.prefsChanged, appPrefs());
}

function setLitterboxExpiry(id: unknown): void {
  const expiry = LITTERBOX_EXPIRIES.find((e) => e.id === id)?.id;
  if (!expiry || expiry === settings.litterboxExpiry) return;
  settings.litterboxExpiry = expiry;
  saveSettingsNow(); // a user preference: on disk right away, so it survives any kind of exit
  buildMenu();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.prefsChanged, appPrefs());
}

function setReleaseNotified(tag: unknown): void {
  if (!isReleaseTag(tag) || tag === settings.releaseNotified) return;
  settings.releaseNotified = tag;
  saveSettingsNow(); // on disk right away: the pop-up must not come back after a restart
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.prefsChanged, appPrefs());
}

function setSkin(id: unknown): void {
  if (typeof id !== 'string' || !SKIN_ID_RE.test(id) || id === settings.skin) return;
  settings.skin = id;
  saveSettingsNow(); // a user preference: on disk right away, so it survives any kind of exit
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.prefsChanged, appPrefs());
}

/** The user's skins: files in <userData>/skins (see skin-store.ts). */
const skinStore = (): SkinStore => new SkinStore(path.join(app.getPath('userData'), 'skins'));

// ---------------------------------------------------------------------------
// Uploads: the chosen file host in its own window; its link goes into the input
// ---------------------------------------------------------------------------

const uploads = new UploadWindow({
  iconPath: ICON_PATH,
  onLinks: (urls) => deliverUploadLinks(urls),
});

function openUpload(): void {
  uploads.open(uploadHost(settings.uploadHost), { litterboxExpiry: settings.litterboxExpiry });
}

function deliverUploadLinks(urls: string[]): void {
  const safe = urls.filter((u) => parseUrl(u)?.protocol === 'https:').slice(0, 20);
  if (!safe.length) return;
  focusMainWindow();
  mainWindow?.webContents.send(IPC.uploadLinks, safe);
}

function showNotification(n: DesktopNotification): void {
  const whisper = n.kind === 'whisper';
  if (whisper ? !settings.notifyWhispers : !settings.notifyMentions) return;
  // "Only from people I've tagged" (/tag).
  if ((whisper ? settings.notifyWhispersTaggedOnly : settings.notifyMentionsTaggedOnly) && !n.tagged) return;
  background.notify(n);
}

function attention(): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isFocused()) return;
  if (process.platform === 'darwin') app.dock?.bounce('informational');
  else mainWindow.flashFrame(true);
}

function setZoom(factor: number): void {
  const z = Math.round(Math.min(3, Math.max(0.5, factor)) * 10) / 10;
  settings.zoomFactor = z;
  saveSettings();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.setZoomFactor(z);
}

function sendMenuCommand(command: MenuCommand): void {
  focusMainWindow();
  mainWindow?.webContents.send(IPC.menuCommand, command);
}

function notifyAuthChanged(): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.authChanged);
}

// ---------------------------------------------------------------------------
// destiny.gg pages, login, logout
// ---------------------------------------------------------------------------

const REMEMBER_ME_SCRIPT = `(() => {
  for (const cb of document.querySelectorAll('input[type="checkbox"][name="rememberme"]')) {
    if (!cb.checked) {
      cb.checked = true;
      cb.dispatchEvent(new Event('input', { bubbles: true }));
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
})();`;

function dggWindowOptions(width: number, height: number, title: string): Electron.BrowserWindowConstructorOptions {
  return {
    width,
    height,
    title,
    icon: process.platform === 'darwin' ? undefined : ICON_PATH,
    backgroundColor: '#141414',
    autoHideMenuBar: true,
    webPreferences: {
      partition: PARTITION,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: true,
    },
  };
}

function openDggPageWindow(url: string): void {
  const win = new BrowserWindow(dggWindowOptions(1100, 800, 'destiny.gg'));
  win.setMenuBarVisibility(false);
  win.webContents.loadURL(url).catch(() => {});
}

/** Returns the logged-in nick for the app session, or null for a guest. */
async function fetchCurrentUser(ses: Session = dggSession): Promise<string | null> {
  const res = await proxyRequest(ses, { url: `${DGG_ORIGIN}/api/chat/me`, credentials: true });
  if (res.status !== 200) return null;
  try {
    const body = JSON.parse(res.body) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return null;
    // Accept both a bare user object and a { success, data: user } envelope.
    const inner = body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : body;
    if (body.success === false) return null;
    const nick = inner.nick ?? inner.username;
    return typeof nick === 'string' && nick ? nick : 'your account';
  } catch {
    return null;
  }
}

function openLoginWindow(): void {
  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.focus();
    return;
  }
  const win = new BrowserWindow(dggWindowOptions(560, 780, 'Log in to destiny.gg'));
  loginWindow = win;
  win.setMenuBarVisibility(false);
  const wc = win.webContents;
  loginFlow.set(wc.id, true);
  let finishing = false;

  const finishIfLoggedIn = async () => {
    if (finishing) return;
    finishing = true;
    const nick = await fetchCurrentUser();
    if (nick) {
      if (!win.isDestroyed()) win.close();
      await removeDggCookies([KEY_COOKIE]);
      notifyAuthChanged();
    } else {
      finishing = false;
    }
  };

  // After a successful sign-in the site sends the browser to `follow`
  // (/embed/chat). Stop there: the session cookies are already stored.
  const intercept = (event: Electron.Event, raw: string) => {
    const u = parseUrl(raw);
    if (u && isDggUrl(u) && !pathStartsWith(u.pathname, AUTH_DGG_PATHS) && u.pathname !== '/') {
      if (pathStartsWith(u.pathname, [CHAT_PATH])) {
        event.preventDefault();
        void finishIfLoggedIn();
      }
    }
  };
  wc.on('will-redirect', (event) => intercept(event, event.url));
  wc.on('will-navigate', (event) => intercept(event, event.url));
  let offeredBrowser = false;
  wc.on('did-navigate', (_e, raw) => {
    const u = parseUrl(raw);
    if (u && isDggUrl(u) && !pathStartsWith(u.pathname, AUTH_DGG_PATHS)) void finishIfLoggedIn();
    // Twitch rejects sign-ins from embedded browsers ("browser not supported",
    // error 5025) before the password step. Offer the system browser instead.
    if (u && !offeredBrowser && (u.hostname === 'twitch.tv' || u.hostname.endsWith('.twitch.tv'))) {
      offeredBrowser = true;
      void hooks
        .messageBox(win, {
          type: 'info',
          buttons: ['Use session cookies', 'Try here anyway'],
          defaultId: 0,
          cancelId: 1,
          title: 'Twitch sign-in',
          message: 'Twitch usually refuses sign-in inside apps.',
          detail:
            'It shows "Your browser is not supported" before the password step. Sign in to destiny.gg in your normal browser instead, then copy two cookies into the app (the app shows you how).',
        })
        .then(({ response }) => {
          if (response !== 0) return;
          if (!win.isDestroyed()) win.close();
          openCookieLogin();
        });
    }
  });
  wc.on('did-finish-load', () => {
    const u = parseUrl(wc.getURL());
    if (u && isDggUrl(u) && pathStartsWith(u.pathname, ['/login'])) {
      wc.executeJavaScriptInIsolatedWorld(1337, [{ code: REMEMBER_ME_SCRIPT }]).catch(() => {});
    }
  });
  win.on('closed', () => {
    if (loginWindow === win) loginWindow = null;
  });
  wc.loadURL(LOGIN_URL).catch(() => {});
}

async function logout(): Promise<void> {
  const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const options: Electron.MessageBoxOptions = {
    type: 'question',
    buttons: ['Log out', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    title: 'Log out',
    message: 'Log out of destiny.gg in this app?',
    detail: 'This removes the saved login from this app. Your chat settings stay.',
  };
  const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
  if (response !== 0) return;
  await dggSession.clearStorageData({ storages: ['cookies'] });
  await dggSession.cookies.flushStore().catch(() => {});
  notifyAuthChanged();
}

function openCookieLogin(mode: 'manual' | 'key' = 'manual'): void {
  if (cookieWindow && !cookieWindow.isDestroyed()) {
    cookieWindow.focus();
    return;
  }
  const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const win = new BrowserWindow({
    width: 560,
    height: 720,
    ...(parent ? { parent } : {}),
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: mode === 'key' ? 'Log in with a login key' : 'Log in with session cookies',
    icon: process.platform === 'darwin' ? undefined : ICON_PATH,
    backgroundColor: '#1a1a1a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(ROOT, 'cookie-preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  cookieWindow = win;
  win.setMenuBarVisibility(false);
  win.on('closed', () => {
    if (cookieWindow === win) cookieWindow = null;
  });
  win
    .loadFile(path.join(ROOT, 'pages', 'cookie-login.html'), { query: { mode, platform: process.platform } })
    .catch(() => {});
}

// ---------------------------------------------------------------------------
// "Log in on your phone": this computer's login as a QR code for the Android app
// ---------------------------------------------------------------------------

let phoneLoginWindow: BrowserWindow | null = null;

function openPhoneLogin(): void {
  if (phoneLoginWindow && !phoneLoginWindow.isDestroyed()) {
    phoneLoginWindow.focus();
    return;
  }
  const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const win = new BrowserWindow({
    width: 440,
    height: 700,
    ...(parent ? { parent } : {}),
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: 'Log in on your phone',
    icon: process.platform === 'darwin' ? undefined : ICON_PATH,
    backgroundColor: '#1a1a1a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(ROOT, 'phone-login-preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  phoneLoginWindow = win;
  win.setMenuBarVisibility(false);
  // The code is a credential: keep it out of screen captures where the OS supports that.
  win.setContentProtection(true);
  win.on('closed', () => {
    if (phoneLoginWindow === win) phoneLoginWindow = null;
  });
  win.loadFile(path.join(ROOT, 'pages', 'phone-login.html')).catch(() => {});
}

interface PhoneLoginCode {
  ok: boolean;
  error?: string;
  dataUrl?: string;
  kind?: PhoneLogin['kind'];
  expiresAt?: number;
}

/** The current login as a QR image (only for a logged-in user; never for a guest's temporary sid). */
async function phoneLoginCode(): Promise<PhoneLoginCode> {
  const cookies = await dggSession.cookies.get({ url: DGG_ORIGIN });
  const value = (name: string) => cookies.find((c) => c.name === name && c.value)?.value;
  const key = value(KEY_COOKIE);
  let login: PhoneLogin | null = null;
  if (key) login = { kind: 'key', key };
  else if ((value('sid') || value('rememberme')) && (await fetchCurrentUser())) {
    login = { kind: 'session', sid: value('sid'), rememberme: value('rememberme') };
  }
  if (!login) return { ok: false, error: 'Log in to destiny.gg on this computer first.' };
  let text: string;
  try {
    text = encodePhoneLogin(login);
  } catch {
    return { ok: false, error: 'This login can’t be moved to a phone. Log in again on this computer.' };
  }
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  return { ok: true, dataUrl: qr.createDataURL(6, 4), kind: login.kind, expiresAt: Date.now() + PHONE_LOGIN_TTL_MS };
}

/** Removes destiny.gg cookies with these names (any domain/path variant). */
async function removeDggCookies(names: readonly string[]): Promise<void> {
  for (const name of names) {
    for (const c of await dggSession.cookies.get({ name })) {
      const host = (c.domain ?? '').replace(/^\./, '');
      if (!isDggHost(host)) continue;
      await dggSession.cookies.remove(`https://${host}${c.path || '/'}`, c.name).catch(() => {});
    }
  }
}

/** Checks a login key with the chat server, then stores it as the `authtoken` cookie. */
async function applyLoginKey(raw: unknown): Promise<{ ok: boolean; error?: string; nick?: string }> {
  const key = typeof raw === 'string' ? raw.trim() : '';
  if (!key) return { ok: false, error: 'Paste your login key.' };
  if (!isPlausibleLoginKey(key)) {
    return { ok: false, error: 'That doesn\u2019t look like a login key (10\u201364 letters and digits).' };
  }
  const check = await verifyLoginKey(key, DEFAULT_CONFIG.wsUrl, userAgent);
  if (!check.ok) return check;
  // One login method at a time: an old `sid` would hide the key from chat.
  await removeDggCookies([...SESSION_COOKIES, KEY_COOKIE]);
  await dggSession.cookies.set({
    url: 'https://www.destiny.gg',
    domain: '.destiny.gg',
    path: '/',
    name: LOGIN_KEY_COOKIE,
    value: key,
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
    expirationDate: Date.now() / 1000 + 365 * 86400,
  });
  await dggSession.cookies.flushStore().catch(() => {});
  notifyAuthChanged();
  return { ok: true, nick: check.nick };
}

const COOKIE_VALUE_RE = /^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]{1,4096}$/;

async function applySessionCookies(
  sidRaw: unknown,
  remRaw: unknown,
): Promise<{ ok: boolean; error?: string; nick?: string }> {
  const sid = typeof sidRaw === 'string' ? sidRaw.trim() : '';
  const rememberme = typeof remRaw === 'string' ? remRaw.trim() : '';
  if (!sid && !rememberme) return { ok: false, error: 'Enter at least one cookie value.' };
  if (sid && !COOKIE_VALUE_RE.test(sid)) return { ok: false, error: 'The sid value contains invalid characters.' };
  if (rememberme && !COOKIE_VALUE_RE.test(rememberme)) {
    return { ok: false, error: 'The rememberme value contains invalid characters.' };
  }
  const now = Date.now() / 1000;
  const base = {
    url: DGG_ORIGIN,
    domain: '.destiny.gg',
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'lax' as const,
  };
  const write = async (ses: Session) => {
    if (sid) await ses.cookies.set({ ...base, name: 'sid', value: sid, expirationDate: now + 30 * 86400 });
    if (rememberme) {
      await ses.cookies.set({ ...base, name: 'rememberme', value: rememberme, expirationDate: now + 365 * 86400 });
    }
  };
  // Check the cookies in a throwaway in-memory session first, so values
  // destiny.gg rejects never replace (or pollute) the saved login.
  const probe = session.fromPartition(`dgg-verify-${Date.now()}-${Math.random()}`);
  probe.setUserAgent(userAgent);
  let nick: string | null = null;
  try {
    await write(probe);
    nick = await fetchCurrentUser(probe);
  } finally {
    await probe.clearStorageData().catch(() => {});
  }
  if (!nick) {
    return {
      ok: false,
      error: 'destiny.gg did not accept these cookies. Copy them again from a logged-in browser and retry.',
    };
  }
  await removeDggCookies([...SESSION_COOKIES, KEY_COOKIE]);
  await write(dggSession);
  await dggSession.cookies.flushStore().catch(() => {});
  notifyAuthChanged();
  return { ok: true, nick };
}

async function showAccountStatus(): Promise<void> {
  const nick = await fetchCurrentUser();
  const options: Electron.MessageBoxOptions = {
    type: 'info',
    title: 'Account',
    message: nick ? `Logged in as ${nick}` : 'Not logged in',
    detail: nick ? '' : 'Use Account › Log In to sign in with your destiny.gg account.',
  };
  if (mainWindow) await dialog.showMessageBox(mainWindow, options);
  else await dialog.showMessageBox(options);
}

// ---------------------------------------------------------------------------
// Client configuration (scraped from the official chat page)
// ---------------------------------------------------------------------------

async function loadClientConfig(): Promise<ClientConfig> {
  // Loading the chat page the way the website does also lets the site turn a
  // `rememberme` cookie into a fresh session before the websocket connects.
  const res = await proxyRequest(dggSession, {
    url: `${DGG_ORIGIN}${CHAT_PATH}`,
    credentials: true,
    headers: { Accept: 'text/html,application/xhtml+xml' },
  });
  if (!res.ok) return { ...DEFAULT_CONFIG, cacheKey: String(Date.now()) };
  const config = parseClientConfig(res.body);
  if (!config.cacheKey) config.cacheKey = String(Date.now());
  return config;
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

function fromChatUi(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return !!mainWindow && event.sender === mainWindow.webContents && isAppUrl(event.senderFrame?.url ?? '');
}

function registerIpc(): void {
  ipcMain.on(IPC.wsConnect, (event, url: unknown) => {
    if (fromChatUi(event) && typeof url === 'string') void socket.connect(url);
  });
  ipcMain.on(IPC.wsDisconnect, (event) => {
    if (fromChatUi(event)) socket.disconnect();
  });
  ipcMain.on(IPC.wsSend, (event, frame: unknown) => {
    if (fromChatUi(event) && typeof frame === 'string' && frame.length <= 65536) socket.send(frame);
  });
  ipcMain.handle(IPC.http, (event, request) => {
    if (!fromChatUi(event)) return { ok: false, status: 0, body: 'denied', contentType: '' };
    return proxyRequest(dggSession, request);
  });
  ipcMain.handle(IPC.clientConfig, (event) => (fromChatUi(event) ? loadClientConfig() : DEFAULT_CONFIG));
  ipcMain.on(IPC.login, (event) => fromChatUi(event) && openLoginWindow());
  ipcMain.on(IPC.logout, (event) => fromChatUi(event) && void logout());
  ipcMain.on(IPC.cookieLogin, (event) => fromChatUi(event) && openCookieLogin());
  ipcMain.on(IPC.loginKey, (event) => fromChatUi(event) && openCookieLogin('key'));
  ipcMain.on(IPC.phoneLoginOpen, (event) => fromChatUi(event) && openPhoneLogin());
  ipcMain.handle(IPC.phoneLoginCode, (event) =>
    phoneLoginWindow && !phoneLoginWindow.isDestroyed() && event.sender === phoneLoginWindow.webContents
      ? phoneLoginCode()
      : { ok: false, error: 'denied' },
  );
  ipcMain.handle(IPC.savedLogin, async (event) =>
    fromChatUi(event) ? savedLogin(await dggSession.cookies.get({ url: 'https://chat.destiny.gg/ws' })) : null,
  );
  ipcMain.on(IPC.openExternal, (event, url: unknown) => {
    if (fromChatUi(event) && typeof url === 'string') openExternalSafe(url);
  });
  ipcMain.on(IPC.openDggPage, (event, url: unknown) => {
    if (fromChatUi(event) && typeof url === 'string') handleWindowOpen(url);
  });
  ipcMain.on(IPC.attention, (event) => fromChatUi(event) && attention());
  ipcMain.on(IPC.focusWindow, (event) => fromChatUi(event) && focusMainWindow());
  ipcMain.on(IPC.uploadOpen, (event) => fromChatUi(event) && openUpload());
  ipcMain.on(IPC.prefsSetUploadHost, (event, id: unknown) => fromChatUi(event) && setUploadHost(id));
  ipcMain.on(IPC.prefsSetLitterboxExpiry, (event, id: unknown) => fromChatUi(event) && setLitterboxExpiry(id));
  ipcMain.on(IPC.prefsSetSkin, (event, id: unknown) => fromChatUi(event) && setSkin(id));
  ipcMain.on(IPC.prefsSetReleaseNotified, (event, tag: unknown) => fromChatUi(event) && setReleaseNotified(tag));
  ipcMain.handle(IPC.installRelease, (event, tag: unknown) => {
    if (!fromChatUi(event)) return { ok: false, message: 'Updates are only available from the chat window.' };
    if (!releaseInstaller) return { ok: false, message: 'In-app installation is available in packaged DGGr releases.' };
    return releaseInstaller.install(tag);
  });
  ipcMain.handle(IPC.skinsList, (event) => (fromChatUi(event) ? skinStore().list() : []));
  ipcMain.handle(IPC.skinsSave, (event, id: unknown, json: unknown) =>
    fromChatUi(event) ? skinStore().save(id, json) : false,
  );
  ipcMain.handle(IPC.skinsRemove, (event, id: unknown) => {
    if (fromChatUi(event)) skinStore().remove(id);
  });
  ipcMain.handle(IPC.skinsExport, (event, fileName: unknown, json: unknown) =>
    fromChatUi(event) && mainWindow ? exportSkinFile(mainWindow, fileName, json) : false,
  );
  ipcMain.handle(IPC.skinsImport, (event) =>
    fromChatUi(event) && mainWindow ? importSkinFile(mainWindow) : { cancelled: true },
  );
  ipcMain.handle(IPC.skinsPickImage, (event, kind: unknown) =>
    fromChatUi(event) && mainWindow ? pickSkinImage(mainWindow, kind) : { cancelled: true },
  );
  ipcMain.on(IPC.setUnread, (event, count: unknown) => {
    if (!fromChatUi(event) || typeof count !== 'number' || !Number.isFinite(count)) return;
    const n = Math.max(0, Math.floor(count));
    if (n > unreadCount) attention();
    unreadCount = n;
    if (process.platform !== 'win32') app.setBadgeCount(n);
    background.setUnreadWhispers(n);
  });
  ipcMain.on(IPC.notify, (event, payload: Partial<DesktopNotification> | undefined) => {
    if (!fromChatUi(event) || !payload || typeof payload !== 'object') return;
    showNotification({
      kind: payload.kind === 'whisper' ? 'whisper' : 'mention',
      title: String(payload.title ?? ''),
      body: String(payload.body ?? ''),
      nick: typeof payload.nick === 'string' ? payload.nick : undefined,
      tagged: payload.tagged === true,
    });
  });
  ipcMain.handle(IPC.prefsGet, (event) => (fromChatUi(event) ? appPrefs() : null));
  ipcMain.on(IPC.prefsSet, (event, key: unknown, value: unknown) => {
    if (fromChatUi(event) && typeof key === 'string' && typeof value === 'boolean') setPref(key as AppPrefKey, value);
  });
  ipcMain.handle(IPC.appInfo, (event) => {
    if (!fromChatUi(event) || !mainWindow) throw new Error('App info is only available to the chat window.');
    return {
      version: app.getVersion(),
      platform: process.platform,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      visible: mainWindow.isVisible() && !mainWindow.isMinimized(),
    };
  });

  ipcMain.handle(IPC.cookieSubmit, async (event, payload: { sid?: unknown; rememberme?: unknown } | undefined) => {
    if (!cookieWindow || event.sender !== cookieWindow.webContents) return { ok: false, error: 'Not allowed.' };
    try {
      const result = await applySessionCookies(payload?.sid, payload?.rememberme);
      if (result.ok) setTimeout(() => cookieWindow && !cookieWindow.isDestroyed() && cookieWindow.close(), 1200);
      return result;
    } catch (err) {
      return { ok: false, error: `Could not set cookies: ${(err as Error).message}` };
    }
  });
  ipcMain.handle(IPC.keySubmit, async (event, key: unknown) => {
    if (!cookieWindow || event.sender !== cookieWindow.webContents) return { ok: false, error: 'Not allowed.' };
    try {
      const result = await applyLoginKey(key);
      if (result.ok) setTimeout(() => cookieWindow && !cookieWindow.isDestroyed() && cookieWindow.close(), 1200);
      return result;
    } catch (err) {
      return { ok: false, error: `Could not log in: ${(err as Error).message}` };
    }
  });
  ipcMain.on(IPC.keyOpenPage, (event) => {
    if (cookieWindow && event.sender === cookieWindow.webContents) openExternalSafe(LOGIN_KEY_PAGE);
  });
  ipcMain.on(IPC.cookieOpenBrowser, (event) => {
    if (cookieWindow && event.sender === cookieWindow.webContents) openExternalSafe(BROWSER_LOGIN_URL);
  });
  ipcMain.on(IPC.cookieCancel, (event) => {
    if (cookieWindow && event.sender === cookieWindow.webContents) cookieWindow.close();
  });
}

// ---------------------------------------------------------------------------
// Application menu
// ---------------------------------------------------------------------------

function buildMenu(): void {
  const isMac = process.platform === 'darwin';
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: isMac ? 'Account' : 'File',
      submenu: [
        { label: 'Log In…', click: () => openLoginWindow() },
        { label: 'Log In with Login Key…', click: () => openCookieLogin('key') },
        { label: 'Log In with Session Cookies… (for Twitch, Google, Kick)', click: () => openCookieLogin() },
        { label: 'Log In on Your Phone…', click: () => openPhoneLogin() },
        { label: 'Account Status', click: () => void showAccountStatus() },
        { type: 'separator' },
        { label: 'Upload a File…', accelerator: 'CmdOrCtrl+Shift+U', click: () => openUpload() },
        {
          label: 'Upload Site',
          submenu: UPLOAD_HOSTS.map((h) => ({
            label: h.label,
            type: 'radio' as const,
            checked: settings.uploadHost === h.id,
            click: () => setUploadHost(h.id),
          })),
        },
        {
          label: 'Litterbox Keeps Files For',
          submenu: LITTERBOX_EXPIRIES.map((e) => ({
            label: e.label,
            type: 'radio' as const,
            checked: settings.litterboxExpiry === e.id,
            click: () => setLitterboxExpiry(e.id),
          })),
        },
        { label: 'Log Out', click: () => void logout() },
        { type: 'separator' },
        { label: 'Open destiny.gg in Browser', click: () => openExternalSafe(DGG_ORIGIN) },
        { label: 'Open Profile', click: () => openDggPageWindow(`${DGG_ORIGIN}/profile`) },
        { type: 'separator' },
        {
          label: 'Keep Running in Tray When Closed',
          type: 'checkbox',
          checked: settings.closeToTray,
          click: (item) => setPref('closeToTray', item.checked),
        },
        {
          label: canStartAtLogin() ? 'Start at Login' : 'Start at Login (installed app only)',
          type: 'checkbox',
          checked: settings.startAtLogin,
          enabled: canStartAtLogin(),
          click: (item) => setPref('startAtLogin', item.checked),
        },
        { type: 'separator' },
        { label: 'Quit DGGr', accelerator: 'CmdOrCtrl+Q', click: () => quitApp() },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Chat Settings', accelerator: 'CmdOrCtrl+,', click: () => sendMenuCommand('open-settings') },
        { label: 'Skins…', click: () => sendMenuCommand('open-skins') },
        { label: 'Reconnect', accelerator: 'CmdOrCtrl+Shift+R', click: () => sendMenuCommand('reconnect') },
        {
          label: 'Reload App',
          accelerator: 'CmdOrCtrl+R',
          click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.reload(),
        },
        { type: 'separator' },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: () => setZoom(settings.zoomFactor + 0.1) },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => setZoom(settings.zoomFactor - 0.1) },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => setZoom(1) },
        { type: 'separator' },
        {
          label: 'Always on Top',
          type: 'checkbox',
          checked: settings.alwaysOnTop,
          accelerator: 'CmdOrCtrl+Shift+T',
          click: (item) => {
            settings.alwaysOnTop = item.checked;
            saveSettings();
            mainWindow?.setAlwaysOnTop(item.checked);
          },
        },
        ...(isMac
          ? []
          : [
              {
                label: 'Hide Menu Bar (press Alt to show)',
                type: 'checkbox' as const,
                checked: settings.hideMenuBar,
                click: (item: Electron.MenuItem) => {
                  settings.hideMenuBar = item.checked;
                  saveSettings();
                  mainWindow?.setAutoHideMenuBar(item.checked);
                  mainWindow?.setMenuBarVisibility(!item.checked);
                },
              },
            ]),
        { type: 'separator' },
        { role: 'togglefullscreen' },
        {
          label: 'Toggle Developer Tools',
          accelerator: isMac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I',
          click: () => mainWindow?.webContents.toggleDevTools(),
        },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Feature Requests && Bug Reports…', click: () => sendMenuCommand('feedback') },
        { type: 'separator' },
        {
          label: 'About DGGr',
          click: () => {
            const options: Electron.MessageBoxOptions = {
              type: 'info',
              title: 'About DGGr',
              message: `DGGr ${app.getVersion()}`,
              detail: `Desktop client for destiny.gg chat.\nElectron ${process.versions.electron} · Chromium ${process.versions.chrome}\n\n${FEEDBACK_NOTE}\n\nNot affiliated with destiny.gg.`,
            };
            if (mainWindow) void dialog.showMessageBox(mainWindow, options);
            else void dialog.showMessageBox(options);
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

app.on('second-instance', () => focusMainWindow());

app.whenReady().then(() => {
  if (app.isPackaged) releaseInstaller = createDesktopInstaller();
  loadSettings();
  setupDggSession();
  setupAppSession();
  setupUploadSession(userAgent);
  ensureWindowsShortcut(APP_ID);
  background = new Background({
    iconPath: ICON_PATH,
    show: () => focusMainWindow(),
    toggle: () => toggleMainWindow(),
    quit: () => quitApp(),
    menuState: () => appPrefs(),
    setPref: (key, value) => setPref(key, value),
    isWindowFocused: () =>
      !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused(),
    onNotificationClick: (kind, nick) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.notificationClick, { kind, nick });
    },
  });
  const hasTray = background.createTray();
  // Keep the login item pointing at the current executable (e.g. after an update).
  if (settings.startAtLogin && canStartAtLogin()) {
    try {
      setStartAtLogin(true);
    } catch {
      /* ignore */
    }
  }
  registerIpc();
  buildMenu();
  // Started by the OS at login: stay in the tray (only if there is a tray to come back from).
  createMainWindow(hasTray && launchedHidden());
  if (process.env.PORTABLE_EXECUTABLE_FILE && process.argv.includes(PORTABLE_FAILURE_ARG)) {
    void dialog.showMessageBox({
      type: 'warning',
      title: 'DGGr update',
      message: 'The portable update could not finish.',
      detail:
        'The previous version has reopened. Close any other copies, check that the folder is writable, and try Update in Settings again.',
    });
  }
  powerMonitor.on('shutdown', () => {
    quitting = true;
    app.quit();
  });

  const selftest = path.join(ROOT, '..', 'scripts', 'selftest.cjs');
  if (process.env.DGG_SELFTEST && !app.isPackaged && fs.existsSync(selftest)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require(selftest)({
      app,
      hooks,
      installTarUpdate,
      tarAppArchiveIsFile,
      getMainWindow: () => mainWindow,
      getLoginWindow: () => loginWindow,
      openLoginWindow,
      openCookieLogin,
      getCookieWindow: () => cookieWindow,
      dggSession: () => dggSession,
      loginFlow,
      background: () => background,
      settings: () => settings,
      getUploadWindow: () => uploads.window,
      uploadSession: () => session.fromPartition(UPLOAD_PARTITION),
      deliverUploadLinks,
      openPhoneLogin,
      getPhoneLoginWindow: () => phoneLoginWindow,
    });
  }

  app.on('activate', () => focusMainWindow());
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  releaseInstaller?.stop();
  quitting = true;
  persistAll();
  socket.disconnect();
});
