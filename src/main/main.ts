import { MAX_REPORT_BODY, reportMailto } from '../shared/message-report';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  powerMonitor,
  protocol,
  safeStorage,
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
import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import {
  IPC,
  notificationRef,
  type AppPrefKey,
  type AppPrefs,
  type ClientConfig,
  type DesktopNotification,
  type MenuCommand,
  type NotificationClick,
  type WsEvent,
} from '../shared/ipc';
import {
  Background,
  canStartAtLogin,
  ensureWindowsShortcut,
  isWindowsStore,
  launchedHidden,
  setStartAtLogin,
  startAtLoginLabel,
} from './background';
import { showWindowWhenReady } from './window-startup';
import { guardXEmbed, openXPost } from './x-embed';
import { DEFAULT_SETTINGS, parseWindowSettings, type WindowSettings } from './window-settings';
import { DEFAULT_CONFIG, parseClientConfig } from './client-config';
import { chatCookieHeader, KEY_COOKIE, savedLogin, SESSION_COOKIES } from './auth-cookies';
import { DggSocket } from './dgg-socket';
import { googleLoginPost, googleLoginUrl } from './google-login';
import { FEEDBACK_NOTE } from '../shared/feedback';
import { encodePhoneLogin, PHONE_LOGIN_TTL_MS, type PhoneLogin } from '../shared/phone-login';
import qrcode from 'qrcode-generator';
import { LITTERBOX_EXPIRIES, UPLOAD_HOSTS, uploadHost } from '../shared/uploads';
import { setupUploadSession, UPLOAD_PARTITION, uploadContents, UploadWindow } from './upload-window';
import { checkPastedFiles, clearPastedFiles, writePastedFiles } from './paste-upload';
import { isPlausibleLoginKey, LOGIN_KEY_COOKIE, LOGIN_KEY_PAGE, verifyLoginKey } from './login-key';
import { DGG_ORIGIN, isDggHost, isMainProcessUrl, proxyRequest } from './http-proxy';
import { exportSkinFile, importSkinFile, pickSkinImage, SkinStore } from './skin-store';
import { SKIN_ID_RE } from '../shared/skin-files';
import {
  EXTERNAL_SOURCES,
  isExternalKeyField,
  keyFieldSource,
  KICK_WEBHOOK_ADDRESS,
  KICK_WEBHOOK_HOST,
  KICK_WEBHOOK_PORT,
  parseExternalChats,
  parseKickMute,
  isKickUserId,
  shortcutAccelerator,
  SOURCE_LABELS,
  type ExternalChatMessage,
  type ExternalSourceId,
  type ExternalStatus,
} from '../shared/external-chats';
import { YouTubeChatReader, type ApiResponse } from './youtube-chat';
import { KickChatReader, type KickRequest } from './kick-chat';
import { KickWebhookServer } from './kick-webhook-server';
import {
  freshToken,
  GOOGLE_OAUTH,
  KICK_OAUTH,
  KICK_AUTHORIZATION_LOST,
  signIn,
  SIGN_IN_CANCELLED,
  type AuthDeps,
} from './external-auth';
import { checkText, sendToKick, sendToYouTube, type SendResult } from './external-send';
import { kickModerate, type ModerationResult } from './kick-moderation';
import {
  KICK_MODERATION_HELP,
  parseKickModeration,
  parseYouTubeModeration,
  YOUTUBE_MODERATION_HELP,
  type KickModeration,
  type YouTubeModeration,
} from '../shared/moderation';
import { youtubeModerate, type BanIds } from './youtube-moderation';
import { fileExists, findNgrok, NgrokRunner, stopLeftoverNgrok } from './ngrok';
import { kickOwnChannel, youtubeOwnBroadcast } from './own-channel';
import { KeyStore } from './key-store';
import { isReleaseTag } from '../renderer/core/releases';
import { PORTABLE_FAILURE_ARG } from './portable-worker';
import { createDesktopInstaller } from './desktop-release';
import { installTarUpdate, tarAppArchiveIsFile } from './tar-update';
import {
  cascadeBounds,
  MAX_CHAT_WINDOWS,
  NotificationDeduper,
  roundingCorrection,
  type WindowState,
} from './window-set';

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

// A Store (MSIX) app already has the package's AUMID; overriding it would detach its notifications.
if (process.platform === 'win32' && !isWindowsStore()) app.setAppUserModelId(APP_ID);

// ---------------------------------------------------------------------------
// Persistent window settings
// ---------------------------------------------------------------------------

/** Command-line flag (and Windows jump-list task) that opens another chat window. */
const NEW_WINDOW_ARG = '--new-window';
const MIN_CHAT_WIDTH = 300;
const MIN_CHAT_HEIGHT = 360;

let settings = parseWindowSettings();
let settingsPath = '';
let saveTimer: NodeJS.Timeout | undefined;

function loadSettings(): void {
  settingsPath = path.join(app.getPath('userData'), 'window-settings.json');
  try {
    settings = parseWindowSettings(fs.readFileSync(settingsPath, 'utf8'));
  } catch {
    settings = parseWindowSettings();
  }
}

function saveSettingsNow(): boolean {
  clearTimeout(saveTimer);
  if (!settingsPath) return false;
  try {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(`${settingsPath}.tmp`, JSON.stringify(settings, null, 2));
    fs.renameSync(`${settingsPath}.tmp`, settingsPath);
    return true;
  } catch (err) {
    console.error('Failed to save settings:', err);
    return false;
  }
}

/** Debounced save while the window moves or resizes. */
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

async function openExternalSafe(raw: string): Promise<boolean> {
  const u = parseUrl(raw);
  if (!u || !['https:', 'http:', 'mailto:'].includes(u.protocol)) return false;
  try {
    await hooks.openExternal(u.toString());
    return true;
  } catch (err) {
    console.error('openExternal failed:', err);
    return false;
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

/**
 * One chat window: its own page, chat connection and place on screen. The
 * login and app prefs are shared. The **main** window's chat settings and skin
 * are the saved ones; an extra window starts with a copy and keeps its own
 * changes only while it's open (see docs/ARCHITECTURE.md › Several windows).
 */
interface ChatWindow {
  win: BrowserWindow;
  /** Shows the window, applying its saved maximized state on the first show. */
  show: () => void;
  /** The main window: its chat settings and skin are saved. Never more than one. */
  main: boolean;
  socket: DggSocket;
  state: WindowState;
  /** The current chat page has installed its native menu listener. */
  menuReady: boolean;
  /** Unread whispers this window reported. */
  unread: number;
  /** Closed by the user while other windows stay open: no longer part of the saved set. */
  dropped: boolean;
}

/** Open chat windows, oldest first. The main one's state is `settings.bounds`, the others' `extraWindows`. */
const chatWindows: ChatWindow[] = [];
/** The chat window the user used last (menu commands, dialogs, uploads go there). */
let lastFocused: ChatWindow | null = null;
let loginWindow: BrowserWindow | null = null;
let cookieWindow: BrowserWindow | null = null;
let dggSession: Session;
let userAgent = '';
/** Set once the user really quits, so closing the window stops hiding it. */
let quitting = false;
let background: Background;
const loginFlow = new Map<number, boolean>();
const notificationDedupe = new NotificationDeduper();

const chatCookies = async () => chatCookieHeader(await dggSession.cookies.get({ url: 'https://chat.destiny.gg/ws' }));

function liveChatWindows(): ChatWindow[] {
  return chatWindows.filter((c) => !c.win.isDestroyed());
}

function chatWindowFor(contents: WebContents): ChatWindow | null {
  return liveChatWindows().find((c) => c.win.webContents === contents) ?? null;
}

/** The window in front, else the one used last, else the first. */
function activeChatWindow(): ChatWindow | null {
  const live = liveChatWindows();
  return (
    live.find((c) => c.win.isFocused()) ?? (lastFocused && live.includes(lastFocused) ? lastFocused : live[0]) ?? null
  );
}

function mainChatWindow(): ChatWindow | null {
  return liveChatWindows().find((c) => c.main) ?? null;
}

/** The main chat window (also what the self-test calls the main window). */
function primaryWindow(): BrowserWindow | null {
  return mainChatWindow()?.win ?? null;
}

/** A parent for dialogs: the chat window the user is using. */
function dialogParent(): BrowserWindow | undefined {
  return activeChatWindow()?.win;
}

/** Sends to every chat window (shared state changed: prefs, login). */
function broadcast(channel: string, ...args: unknown[]): void {
  for (const c of liveChatWindows()) c.win.webContents.send(channel, ...args);
}

/** Set when quitting: the windows close one by one then, and must not shrink the saved set. */
let windowSetFrozen = false;

/** Saves which windows are open, for the next start, and keeps it as it is until the app exits. */
function freezeWindowSet(): void {
  rememberWindows();
  windowSetFrozen = true;
}

/** Copies the open windows into the settings: the main one, then the extra ones. */
function rememberWindows(): void {
  if (windowSetFrozen) return;
  const main = chatWindows.find((c) => c.main);
  // Without a main window open (closed with no tray), its last place stays saved.
  if (main) {
    settings.bounds = { ...main.state.bounds };
    settings.maximized = main.state.maximized;
  }
  settings.extraWindows = chatWindows
    .filter((c) => !c.main && !c.dropped)
    .map((c) => ({ bounds: { ...c.state.bounds }, maximized: c.state.maximized }));
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

function setupDggSession(): void {
  dggSession = session.fromPartition(PARTITION);
  userAgent = makeUserAgent(dggSession.getUserAgent());
  dggSession.setUserAgent(userAgent);
  app.userAgentFallback = userAgent;
  // The Sec-CH-UA client hints are left as Chromium sends them. They used to
  // claim "Google Chrome", which is the kind of browser spoofing AGENTS.md
  // rule 8 rules out, and it didn't get past Google's embedded-browser check anyway.

  const allowed = new Set(['notifications', 'clipboard-sanitized-write', 'fullscreen']);
  dggSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    callback(allowed.has(permission) && isDggUrl(details?.requestingUrl ?? ''));
  });
  dggSession.setPermissionCheckHandler((_wc, permission, origin) => allowed.has(permission) && isDggUrl(origin ?? ''));
  // Covers redirects and new windows even when Chromium does not fire a navigation event first.
  dggSession.webRequest.onBeforeRequest((request, done) => {
    const inLogin = request.webContentsId !== undefined && loginFlow.has(request.webContentsId);
    const blocked =
      googleLoginUrl(request.url) || (inLogin && googleLoginPost(request.url, request.method, request.uploadData));
    done({ cancel: blocked });
    if (blocked && inLogin && (request.resourceType === 'mainFrame' || request.resourceType === 'subFrame')) {
      handoffGoogleLogin();
    }
  });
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
  if (guardXEmbed(contents, openExternalSafe)) return;

  contents.setWindowOpenHandler(({ url, postBody }) => {
    const u = parseUrl(url);
    if (
      loginFlow.has(contents.id) &&
      (googleLoginUrl(url) ||
        (postBody &&
          googleLoginPost(
            url,
            'POST',
            postBody.data.filter((part) => part.type === 'rawData'),
          )))
    ) {
      handoffGoogleLogin();
      return { action: 'deny' };
    }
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
    if (chatWindowFor(contents)) {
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

interface ChatWindowOptions {
  /** Saved place on screen; a new window opens next to the active one. */
  state?: WindowState;
  startHidden?: boolean;
  /** The main window (saved chat settings and skin); otherwise an extra one. */
  main?: boolean;
}

/** Opens a chat window. Each one runs its own copy of the chat with its own connection. */
function createChatWindow(options: ChatWindowOptions = {}): ChatWindow {
  const from = activeChatWindow();
  const saved =
    options.state?.bounds ??
    cascadeBounds(from && !from.win.isMaximized() ? from.win.getBounds() : null, DEFAULT_SETTINGS.bounds);
  const width = Math.max(MIN_CHAT_WIDTH, Number(saved.width) || DEFAULT_SETTINGS.bounds.width);
  const height = Math.max(MIN_CHAT_HEIGHT, Number(saved.height) || DEFAULT_SETTINGS.bounds.height);
  const position = boundsVisible({ ...saved, width, height }) ? { x: saved.x, y: saved.y } : {};

  const win = new BrowserWindow({
    width,
    height,
    ...position,
    minWidth: MIN_CHAT_WIDTH,
    minHeight: MIN_CHAT_HEIGHT,
    title: options.main ? 'DGGr' : 'DGGr (extra window)',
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
  // Created with a size, Windows at a fractional display scale makes the window
  // a few pixels larger than asked; set it again and correct the rounding
  // (window-set.ts › roundingCorrection). Before the move/resize listeners, so
  // nothing here is saved.
  const placed = { ...position, width, height };
  win.setBounds(placed);
  const fix = roundingCorrection(placed, win.getBounds());
  if (fix) win.setBounds({ ...placed, ...fix });
  let maximizeOnShow = options.state?.maximized === true;
  const cw: ChatWindow = {
    win,
    show: () => {
      // Electron can show a hidden window when maximizing it. Wait until it is meant to appear.
      if (maximizeOnShow) {
        win.maximize();
        maximizeOnShow = false;
      }
      win.show();
    },
    main: options.main === true,
    socket: new DggSocket(
      (event: WsEvent) => {
        if (!win.isDestroyed()) win.webContents.send(IPC.wsEvent, event);
      },
      chatCookies,
      () => userAgent,
    ),
    state: { bounds: { ...position, width, height }, maximized: maximizeOnShow },
    menuReady: false,
    unread: 0,
    dropped: false,
  };
  chatWindows.push(cw);
  if (settings.hideMenuBar) win.setMenuBarVisibility(false);

  if (!options.startHidden) showWindowWhenReady(win, cw.show);

  const rememberBounds = () => {
    if (win.isDestroyed() || maximizeOnShow) return;
    cw.state.maximized = win.isMaximized();
    if (!cw.state.maximized && !win.isMinimized() && !win.isFullScreen()) cw.state.bounds = win.getBounds();
    rememberWindows();
    saveSettings();
  };
  win.on('resize', rememberBounds);
  win.on('move', rememberBounds);
  win.on('close', (event) => {
    rememberBounds();
    if (!quitting && cw.main && settings.closeToTray && background?.tray) {
      // The main window hides instead; the chat keeps running in the tray.
      event.preventDefault();
      win.hide();
      showTrayHintOnce();
    } else if (!quitting && !cw.main) {
      // An extra window closes for good, and its own settings and skin go with it.
      cw.dropped = true;
    }
    rememberWindows();
    saveSettingsNow(); // the set of open windows is on disk at once
  });
  // Windows log-off / shutdown must not be blocked by close-to-tray.
  win.on('session-end', () => {
    // Windows logoff/shutdown can end the process without before-quit.
    quitting = true;
    freezeWindowSet();
    persistAll();
    ngrok.stop();
  });
  win.on('closed', () => {
    cw.socket.disconnect();
    const i = chatWindows.indexOf(cw);
    if (i >= 0) chatWindows.splice(i, 1);
    if (lastFocused === cw) lastFocused = null;
    updateUnread();
  });
  win.on('focus', () => {
    lastFocused = cw;
    win.flashFrame(false);
    background?.seen();
  });

  const wc = win.webContents;
  // With backgroundThrottling off, the renderer sees a visible page even in the tray.
  let awaitingReturn = options.startHidden === true;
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
  wc.on('did-navigate', () => {
    cw.menuReady = false;
  });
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
    cw.menuReady = false;
    if (details.reason !== 'clean-exit') setTimeout(() => !win.isDestroyed() && wc.reload(), 1000);
  });

  // The page learns its role from the URL: an extra window keeps its settings to itself.
  wc.loadURL(cw.main ? APP_URL : `${APP_URL}?window=extra`).catch(() => {});
  return cw;
}

/** File › New Window, Ctrl+Shift+N, the tray, the jump list or a second launch. */
function openNewWindow(): ChatWindow | null {
  // Keep the main window's slot available while it is closed.
  if (liveChatWindows().filter((c) => !c.main).length >= MAX_CHAT_WINDOWS - 1) {
    focusWindow(activeChatWindow());
    return null;
  }
  const cw = createChatWindow();
  rememberWindows();
  saveSettingsNow(); // the set of open windows is on disk at once
  return cw;
}

function focusWindow(cw: ChatWindow | null): void {
  if (!cw || cw.win.isDestroyed()) return;
  if (cw.win.isMinimized()) cw.win.restore();
  if (!cw.win.isVisible()) cw.show();
  cw.win.focus();
}

/** Brings DGGr back: the main window (reopened if it was closed) and any window in the tray. */
function focusMainWindow(): void {
  if (!mainChatWindow()) {
    lastFocused = createChatWindow({ state: { bounds: settings.bounds, maximized: settings.maximized }, main: true });
  }
  for (const c of liveChatWindows()) if (!c.win.isVisible()) c.show();
  focusWindow(activeChatWindow());
}

/** Tray click: hide the windows if DGGr is in front, otherwise bring them back. */
function toggleMainWindow(): void {
  const live = liveChatWindows();
  if (live.some((c) => c.win.isVisible() && c.win.isFocused())) {
    for (const c of live) c.win.hide();
  } else {
    focusMainWindow();
  }
}

/**
 * Starting DGGr again while it runs: windows waiting in the tray come back;
 * if they're all open already, another window opens, as if the app were
 * started twice. Start-at-login (`--hidden`) never opens anything.
 */
function onSecondInstance(argv: readonly string[]): void {
  if (!app.isReady()) return;
  if (argv.includes(NEW_WINDOW_ARG)) {
    openNewWindow();
    return;
  }
  if (argv.includes('--hidden')) return;
  const live = liveChatWindows();
  if (!mainChatWindow() || live.some((c) => !c.win.isVisible())) focusMainWindow();
  else openNewWindow();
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
    pasteUpload: settings.pasteUpload,
    releaseNotified: settings.releaseNotified,
    externalChats: settings.externalChats,
    kickMutes: settings.kickMutes,
    externalKeysSaved: keyStore().savedFields(),
    externalAccounts: Object.fromEntries(
      keyStore()
        .signedIn()
        .map((s) => [s, accountNames.get(s) ?? '']),
    ),
  };
}

// ---------------------------------------------------------------------------
// Power-user chats (Kick, YouTube): app-only choices and the user's own keys
// ---------------------------------------------------------------------------

let keys: KeyStore | null = null;
/** The user's own Kick and Google keys, encrypted (key-store.ts). Only valid after app ready. */
function keyStore(): KeyStore {
  keys ??= new KeyStore(path.join(app.getPath('userData'), 'external-keys.json'), {
    available: () => safeStorage.isAsyncEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptStringAsync(plain),
    decrypt: async (data) => {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(data);
      return { result, reencrypt: shouldReEncrypt };
    },
  });
  return keys;
}

/** Signed-in account names, read from the encrypted tokens once (Settings shows them). */
const accountNames = new Map<ExternalSourceId, string>();
async function loadAccountNames(): Promise<void> {
  for (const source of keyStore().signedIn()) {
    // Older builds may have stored a YouTube sign-in. Only its presence is needed for local removal.
    if (!EXTERNAL_SOURCES.includes(source)) continue;
    const revision = keyStore().tokenRevision(source);
    const tokens = await keyStore().getTokens(source);
    if (revision === keyStore().tokenRevision(source)) accountNames.set(source, tokens?.account ?? '');
  }
  broadcast(IPC.prefsChanged, appPrefs());
}

const OAUTH = { kick: KICK_OAUTH, youtube: __DGGR_YOUTUBE_CHAT__ ? GOOGLE_OAUTH : null } as const;
const CLIENT_FIELDS = {
  kick: ['kickClientId', 'kickClientSecret'],
  youtube: ['youtubeClientId', 'youtubeClientSecret'],
} as const;
const authDeps = (): AuthDeps => ({
  request: kickRequest,
  openExternal: (url) => openExternalSafe(url),
  now: () => Date.now(),
});
let signingIn: ExternalSourceId | null = null;
/** Stops the sign-in that's waiting for the browser (Settings › Cancel sign-in). */
let signInAbort: AbortController | null = null;

function cancelExternalSignIn(): boolean {
  if (!signInAbort) return false;
  signInAbort.abort();
  return true;
}

/** Sign-in for sending, in the system browser (external-auth.ts). */
async function externalSignIn(source: ExternalSourceId): Promise<{ ok: boolean; error?: string }> {
  const provider = OAUTH[source];
  if (!provider) return { ok: false, error: 'YouTube chat is unavailable in this build.' };
  if (signingIn) {
    return {
      ok: false,
      error: `The ${SOURCE_LABELS[signingIn]} sign-in is still waiting for your browser. Finish it, or click Cancel sign-in.`,
    };
  }
  signingIn = source;
  const abort = new AbortController();
  signInAbort = abort;
  // Explicit sign-out and key removal abort this browser flow. A failed refresh of the
  // previous grant may clear that grant while the user is authorizing its replacement.
  try {
    const [idField, secretField] = CLIENT_FIELDS[source];
    const clientId = await keyStore().get(idField);
    const clientSecret = await keyStore().get(secretField);
    if (abort.signal.aborted) return { ok: false, error: SIGN_IN_CANCELLED };
    if (!clientId || !clientSecret) {
      return {
        ok: false,
        error:
          __DGGR_YOUTUBE_CHAT__ && source === 'youtube'
            ? 'Save your Google OAuth client ID and secret first (see “How to set up YouTube”).'
            : 'Save your Kick client ID and secret first.',
      };
    }
    const result = await signIn(provider, clientId, clientSecret, authDeps(), abort.signal);
    if (abort.signal.aborted) return { ok: false, error: SIGN_IN_CANCELLED };
    if (!result.ok) return result;
    if (!(await keyStore().setTokens(source, result.tokens, abort.signal))) {
      if (abort.signal.aborted) return { ok: false, error: SIGN_IN_CANCELLED };
      return { ok: false, error: 'Signed in, but DGGr couldn’t store the sign-in encrypted on this computer.' };
    }
    accountNames.set(source, result.tokens.account);
    buildMenu();
    broadcast(IPC.prefsChanged, appPrefs());
    reconcileExternalChats(source); // "My channel/stream" can start now
    return { ok: true };
  } finally {
    signingIn = null;
    if (signInAbort === abort) signInAbort = null;
  }
}

function externalAccountRemoved(source: ExternalSourceId): void {
  if (source === 'kick') {
    clearKickMutes();
    broadcast(IPC.kickHistory, 'clear');
  }
  accountNames.delete(source);
  buildMenu();
  broadcast(IPC.prefsChanged, appPrefs());
}

function externalSignOut(source: ExternalSourceId): boolean {
  if (!keyStore().removeTokens(source)) return false;
  if (signingIn === source) cancelExternalSignIn();
  externalAccountRemoved(source);
  reconcileExternalChats(source);
  return true;
}

type SendToken = { token: string; account: string } | null;
const tokenReads = new Map<ExternalSourceId, { revision: number; result: Promise<SendToken> }>();

/** Reading, sending and moderation can request the same rotating refresh token at once. */
function sendToken(source: ExternalSourceId): Promise<SendToken> {
  const revision = keyStore().tokenRevision(source);
  const active = tokenReads.get(source);
  if (active?.revision === revision) return active.result;
  const result = readSendToken(source, revision).finally(() => {
    if (tokenReads.get(source)?.result === result) tokenReads.delete(source);
  });
  tokenReads.set(source, { revision, result });
  return result;
}

async function readSendToken(source: ExternalSourceId, revision: number): Promise<SendToken> {
  const provider = OAUTH[source];
  if (!provider) return null;
  const stored = await keyStore().getTokens(source);
  if (!stored) return null;
  const [idField, secretField] = CLIENT_FIELDS[source];
  const clientId = await keyStore().get(idField);
  const clientSecret = await keyStore().get(secretField);
  if (!clientId || !clientSecret || keyStore().tokenRevision(source) !== revision) return null;
  const token = await freshToken(provider, stored, clientId, clientSecret, authDeps(), (t) =>
    keyStore().refreshTokens(source, t, revision),
  );
  if (token === KICK_AUTHORIZATION_LOST) {
    if (keyStore().removeTokens('kick', revision)) {
      externalAccountRemoved('kick');
      // Only "My channel" depends on this user grant. A public channel uses a separate app token.
      if (settings.externalChats.kick.mode === 'mine') void reconcileKick(false);
    }
    return null;
  }
  return token && keyStore().tokenRevision(source) === revision ? { token, account: stored.account } : null;
}

function unavailableSignIn(source: ExternalSourceId, action: string): string {
  if (source === 'kick' && keyStore().signedIn().includes('kick'))
    return 'DGGr couldn’t use your saved Kick sign-in. Try again.';
  return `Sign in to ${SOURCE_LABELS[source]} in Settings › Power user to ${action}.`;
}

/** Sends one message as the signed-in user, to the chat being read. */
async function externalSend(source: ExternalSourceId, raw: string): Promise<SendResult> {
  const chats = settings.externalChats;
  if (!chats.powerUser || !chats[source].show || !chats[source].send) {
    return { ok: false, error: `Sending to ${SOURCE_LABELS[source]} is off.` };
  }
  const checked = checkText(source, raw);
  if ('error' in checked) return { ok: false, error: checked.error };
  const auth = await sendToken(source);
  if (!auth) {
    return {
      ok: false,
      error: `${unavailableSignIn(source, 'send there')} Nothing was sent to ${SOURCE_LABELS[source]}.`,
    };
  }
  if (source === 'kick') {
    const destination = kickReader.destination;
    if (destination === null) {
      return { ok: false, error: 'Kick chat isn’t connected yet, so nothing was sent there.' };
    }
    return sendToKick(kickRequest, auth.token, destination, checked.text, auth.account, Date.now());
  }
  if (__DGGR_YOUTUBE_CHAT__ && youtubeReader) {
    const chatId = youtubeReader.liveChatId;
    if (!chatId) return { ok: false, error: 'YouTube chat isn’t connected yet, so nothing was sent there.' };
    return sendToYouTube(kickRequest, auth.token, chatId, checked.text, auth.account, Date.now());
  }
  return { ok: false, error: 'YouTube chat is unavailable in this build.' };
}

/** Ban ids of the permanent YouTube bans made from DGGr (needed to lift them); kept until DGGr quits. */
const youtubeBans: BanIds | null = __DGGR_YOUTUBE_CHAT__ ? new Map() : null;

/** A moderation command (/ban, /timeout, /unban) as the signed-in user, in the Kick or YouTube chat being read. */
async function externalModerate(source: ExternalSourceId, line: string): Promise<ModerationResult> {
  const chats = settings.externalChats;
  const label = SOURCE_LABELS[source];
  if (!chats.powerUser || !chats[source].show || !chats[source].send) {
    return { ok: false, error: `Sending to ${label} is off.` };
  }
  const command =
    source === 'kick' ? parseKickModeration(line) : __DGGR_YOUTUBE_CHAT__ ? parseYouTubeModeration(line) : null;
  if (!command)
    return {
      ok: false,
      error: __DGGR_YOUTUBE_CHAT__ && source === 'youtube' ? YOUTUBE_MODERATION_HELP : KICK_MODERATION_HELP,
    };
  if ('error' in command) return { ok: false, error: command.error };
  const auth = await sendToken(source);
  if (!auth) return { ok: false, error: unavailableSignIn(source, 'moderate there') };
  if (source === 'kick') {
    const broadcaster = kickReader.broadcaster;
    if (broadcaster === null) return { ok: false, error: 'Kick chat isn’t connected yet, so nothing was done there.' };
    return kickModerate(kickRequest, auth.token, broadcaster, command as KickModeration);
  }
  if (__DGGR_YOUTUBE_CHAT__ && youtubeReader && youtubeBans) {
    const chatId = youtubeReader.liveChatId;
    if (!chatId) return { ok: false, error: 'YouTube chat isn’t connected yet, so nothing was done there.' };
    const channelId = youtubeReader.channelIdOf(command.user);
    if (!channelId) {
      return {
        ok: false,
        error: `DGGr doesn’t know ${command.user}: it can only moderate people who wrote in this YouTube chat since DGGr started reading it. Check the name as YouTube shows it.`,
      };
    }
    return youtubeModerate(kickRequest, auth.token, chatId, channelId, command as YouTubeModeration, youtubeBans);
  }
  return { ok: false, error: 'YouTube chat is unavailable in this build.' };
}

/** Call before broadcasting new preferences when Kick authorization or credentials are removed. */
function clearKickMutes(): void {
  if (!settings.kickMutes.length) return;
  settings.kickMutes = [];
  saveSettingsNow();
}

function setKickMute(id: unknown, name: unknown): boolean {
  if (!isKickUserId(id)) return false;
  const previous = settings.kickMutes;
  const mute = parseKickMute({ id, name });
  if (name !== null && !mute) return false;
  if (previous.some((entry) => entry.id === id) === (mute !== null)) return true;
  settings.kickMutes = mute ? [...previous, mute] : previous.filter((entry) => entry.id !== id);
  if (!saveSettingsNow()) {
    settings.kickMutes = previous;
    return false;
  }
  broadcast(IPC.prefsChanged, appPrefs());
  return true;
}

function setExternalChats(value: unknown): void {
  const next = parseExternalChats(value);
  if (!__DGGR_YOUTUBE_CHAT__) {
    // Preserve choices from an earlier build until the user runs one that supports them again.
    next.youtube = settings.externalChats.youtube;
    if (next.sendTarget === 'youtube') next.sendTarget = settings.externalChats.sendTarget;
  }
  if (JSON.stringify(next) === JSON.stringify(settings.externalChats)) return;
  settings.externalChats = next;
  saveSettingsNow(); // a user preference: on disk right away, so it survives any kind of exit
  buildMenu();
  broadcast(IPC.prefsChanged, appPrefs());
  reconcileExternalChats();
}

function externalKeysChanged(ok: boolean, changedSource: ExternalSourceId | null): boolean {
  if (ok) {
    broadcast(IPC.prefsChanged, appPrefs());
    reconcileExternalChats(changedSource);
  }
  return ok;
}

const externalStatus = new Map<ExternalSourceId, ExternalStatus>(
  EXTERNAL_SOURCES.map((source) => [source, { source, state: 'off', detail: '' }]),
);

function setExternalStatus(status: ExternalStatus): void {
  const before = externalStatus.get(status.source);
  if (before?.state === status.state && before.detail === status.detail) return;
  externalStatus.set(status.source, status);
  broadcast(IPC.externalStatus, status);
}

function deliverExternalMessages(messages: ExternalChatMessage[]): void {
  for (const message of messages) {
    if (message.source === 'kick' && settings.kickMutes.some((mute) => mute.id === message.user.id)) continue;
    broadcast(IPC.externalMessage, message);
  }
}

interface ExternalRequest {
  method: 'GET' | 'POST' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

/**
 * Requests for the power-user chats: only hosts marked 'main' in
 * http-proxy.ts (never reachable from the renderer), from a cookie-less
 * in-memory session. Keys and tokens travel in headers, never in URLs.
 */
async function externalRequest(req: ExternalRequest): Promise<ApiResponse> {
  if (!isMainProcessUrl(req.url)) return { status: 0, body: null };
  try {
    const response = await session.fromPartition('external-chats').fetch(req.url, {
      method: req.method,
      headers: { Accept: 'application/json', ...req.headers },
      body: req.body,
      credentials: 'omit',
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text && text.length <= 2 * 1024 * 1024 ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { status: response.status, body };
  } catch {
    return { status: 0, body: null };
  }
}

function kickRequest(req: KickRequest): Promise<ApiResponse> {
  const headers: Record<string, string> = {};
  let body: string | undefined;
  if (req.token) headers.Authorization = `Bearer ${req.token}`;
  if (req.form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(req.form).toString();
  } else if (req.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(req.json);
  }
  return externalRequest({ method: req.method, url: req.url, headers, body });
}

const timers = {
  setTimer: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimer: (timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

const youtubeReader = __DGGR_YOUTUBE_CHAT__
  ? new YouTubeChatReader({
      get: (url, apiKey) => externalRequest({ method: 'GET', url, headers: { 'X-Goog-Api-Key': apiKey } }),
      onMessages: deliverExternalMessages,
      onStatus: setExternalStatus,
      ...timers,
    })
  : null;
/** What the YouTube reader was started with, so unrelated changes don't restart it. */
let youtubeRunning = '';

// The selftest can run beside a normal DGGr process that owns the tunnel port.
const kickServer = new KickWebhookServer(
  KICK_WEBHOOK_HOST,
  process.env.DGG_SELFTEST && !app.isPackaged ? 0 : KICK_WEBHOOK_PORT,
);
const kickReader = new KickChatReader({
  request: kickRequest,
  onMessages: deliverExternalMessages,
  onStatus: setExternalStatus,
  now: () => Date.now(),
  listenAddress: KICK_WEBHOOK_ADDRESS,
  ...timers,
});
let kickRunning = '';

/** Starts or stops each power-user chat to match the prefs and keys. */
function reconcileExternalChats(keysChanged: ExternalSourceId | null = null): void {
  if (!app.isReady()) return;
  reconcileNgrok();
  if (__DGGR_YOUTUBE_CHAT__ && youtubeReader) void reconcileYouTube(youtubeReader, keysChanged === 'youtube');
  void reconcileKick(keysChanged === 'kick');
}

// "Start ngrok with DGGr": the user's own ngrok runs while Kick chat is on (see ngrok.ts).
const ngrok = new NgrokRunner({
  find: (saved) =>
    findNgrok(saved, {
      pathEnv: process.env.PATH ?? '',
      platform: process.platform,
      localAppData: process.env.LOCALAPPDATA ?? '',
      exists: (f) => fileExists(fs.lstatSync, f),
    }),
  spawn: (file, args, options) => spawn(file, args, options),
  onStatus: (status) => broadcast(IPC.ngrokStatus, status),
  remember: (pid) => {
    try {
      if (pid === null) fs.rmSync(ngrokProcessFile(), { force: true });
      else fs.writeFileSync(ngrokProcessFile(), JSON.stringify({ pid }));
    } catch {
      // Only used to clean up after a crash; starting ngrok doesn't depend on it.
    }
  },
});
// ngrok is a separate program: it must not outlive DGGr, however DGGr ends.
process.on('exit', () => ngrok.stop());

/** The process id of the ngrok DGGr is running, so a crashed DGGr's ngrok can be stopped next time. */
function ngrokProcessFile(): string {
  return path.join(app.getPath('userData'), 'ngrok-process.json');
}

/** A process's command line (to recognise DGGr's own ngrok); null if it isn't running. */
function processCommandLine(pid: number): Promise<string | null> {
  const [file, args] =
    process.platform === 'win32'
      ? [
          path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`,
          ],
        ]
      : ['ps', ['-o', 'command=', '-p', String(pid)]];
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 15_000 }, (error, stdout) => {
      const line = String(stdout).trim();
      resolve(error || !line ? null : line);
    });
  });
}

// Before DGGr starts ngrok for the first time, stop one a crashed DGGr left running.
let ngrokLeftoverChecked: Promise<unknown> | null = null;

function reconcileNgrok(): void {
  ngrokLeftoverChecked ??= stopLeftoverNgrok({
    read: () => {
      try {
        return fs.readFileSync(ngrokProcessFile(), 'utf8');
      } catch {
        return null;
      }
    },
    remove: () => fs.rmSync(ngrokProcessFile(), { force: true }),
    commandLine: processCommandLine,
    kill: (pid) => process.kill(pid),
  }).catch(() => false);
  void ngrokLeftoverChecked.then(() => {
    // The settings as they are now, not when this was asked for.
    const { powerUser, kick } = settings.externalChats;
    if (powerUser && kick.show && kick.startNgrok) ngrok.start(kick.ngrokPath);
    else ngrok.stop();
  });
}

// Reading the keys is async (safeStorage); only the latest check for each chat may act.
let youtubeCheck = 0;
let kickCheck = 0;

/** "My stream": DGGr looks for the user's live broadcast again this often (1 quota unit each). */
const OWN_STREAM_CHECK_MS = 5 * 60_000;
let youtubeOwnTimer: ReturnType<typeof setTimeout> | null = null;

function stopYouTube(reader: YouTubeChatReader, status: ExternalStatus['state'], detail: string): void {
  reader.stop();
  youtubeRunning = '';
  setExternalStatus({ source: 'youtube', state: status, detail });
}

async function reconcileYouTube(reader: YouTubeChatReader, keysChanged: boolean): Promise<void> {
  const check = ++youtubeCheck;
  if (youtubeOwnTimer) clearTimeout(youtubeOwnTimer);
  youtubeOwnTimer = null;
  const yt = settings.externalChats.youtube;
  const wanted = settings.externalChats.powerUser && yt.show;
  const key = wanted ? await keyStore().get('youtubeApiKey') : null;
  if (check !== youtubeCheck) return;
  const mine = yt.mode === 'mine';
  const missing = !wanted
    ? ''
    : !key
      ? 'Add your YouTube API key in Settings › Power user.'
      : mine
        ? keyStore().signedIn().includes('youtube')
          ? ''
          : 'Sign in with Google in Settings › Power user to read your own stream.'
        : yt.stream
          ? ''
          : 'Choose a YouTube stream in Settings › Power user.';
  if (!wanted || !key || missing) {
    // Not startable: stop, and always say what's missing (also on the first check at startup).
    stopYouTube(reader, 'off', missing);
    return;
  }
  let videoId = yt.stream;
  if (mine) {
    // Look again later: catches going live, and the next stream after this one ends.
    const again = () => {
      youtubeOwnTimer = setTimeout(() => void reconcileYouTube(reader, false), OWN_STREAM_CHECK_MS);
    };
    const auth = await sendToken('youtube');
    if (check !== youtubeCheck) return;
    if (!auth)
      return stopYouTube(
        reader,
        'error',
        'Your Google sign-in has expired. Sign in with Google again in Settings › Power user.',
      );
    const own = await youtubeOwnBroadcast(kickRequest, auth.token);
    if (check !== youtubeCheck) return;
    again();
    if ('error' in own) return stopYouTube(reader, 'error', own.error);
    if ('none' in own) {
      return stopYouTube(reader, 'waiting', 'You’re not live on YouTube right now. DGGr checks again every 5 minutes.');
    }
    videoId = own.videoId;
  }
  const signature = `${videoId}|${yt.pollSeconds}`;
  if (signature === youtubeRunning && !keysChanged && reader.running) return;
  reader.stop();
  youtubeRunning = signature;
  reader.start({ videoId, apiKey: key, minIntervalMs: yt.pollSeconds * 1000 });
}

function stopKick(status: ExternalStatus['state'], detail: string): void {
  kickReader.stop();
  kickRunning = '';
  kickServer.stop();
  setExternalStatus({ source: 'kick', state: status, detail });
}

async function reconcileKick(keysChanged: boolean): Promise<void> {
  const check = ++kickCheck;
  const kick = settings.externalChats.kick;
  const wanted = settings.externalChats.powerUser && kick.show;
  const clientId = wanted ? await keyStore().get('kickClientId') : null;
  const clientSecret = wanted ? await keyStore().get('kickClientSecret') : null;
  if (check !== kickCheck) return;
  const mine = kick.mode === 'mine';
  const missing = !wanted
    ? ''
    : !clientId || !clientSecret
      ? 'Add your Kick client ID and secret in Settings › Power user.'
      : mine
        ? keyStore().signedIn().includes('kick')
          ? ''
          : 'Sign in to Kick in Settings › Power user to read your own channel.'
        : kick.channel
          ? ''
          : 'Choose a Kick channel in Settings › Power user.';
  if (!wanted || !clientId || !clientSecret || missing) {
    // Not startable: stop, and always say what's missing (also on the first check at startup).
    stopKick('off', missing);
    return;
  }
  let channel = kick.channel;
  if (mine) {
    const auth = await sendToken('kick');
    if (check !== kickCheck) return;
    if (!auth) return stopKick('error', unavailableSignIn('kick', 'read your own channel'));
    const own = await kickOwnChannel(kickRequest, auth.token);
    if (check !== kickCheck) return;
    if ('error' in own) return stopKick('error', own.error);
    channel = own.slug;
  }
  const signature = channel;
  if (signature === kickRunning && !keysChanged && kickReader.running) return;
  kickReader.stop();
  kickRunning = signature;
  const problem = await kickServer.start((headers, body) => kickReader.handleWebhook(headers, body));
  if (kickRunning !== signature) return; // changed again while the port was opening
  if (problem) {
    setExternalStatus({ source: 'kick', state: 'error', detail: problem });
    return;
  }
  kickReader.start({ channel, clientId, clientSecret });
}

const PREF_KEYS: readonly AppPrefKey[] = [
  'closeToTray',
  'startAtLogin',
  'notifyMentions',
  'notifyWhispers',
  'notifyMentionsTaggedOnly',
  'notifyWhispersTaggedOnly',
  'emotesAsText',
  'pasteUpload',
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
  broadcast(IPC.prefsChanged, appPrefs());
}

function setUploadHost(id: unknown): void {
  const host = UPLOAD_HOSTS.find((h) => h.id === id);
  if (!host || host.id === settings.uploadHost) return;
  settings.uploadHost = host.id;
  saveSettingsNow(); // a user preference: on disk right away, so it survives any kind of exit
  buildMenu();
  broadcast(IPC.prefsChanged, appPrefs());
}

function setLitterboxExpiry(id: unknown): void {
  const expiry = LITTERBOX_EXPIRIES.find((e) => e.id === id)?.id;
  if (!expiry || expiry === settings.litterboxExpiry) return;
  settings.litterboxExpiry = expiry;
  saveSettingsNow(); // a user preference: on disk right away, so it survives any kind of exit
  buildMenu();
  broadcast(IPC.prefsChanged, appPrefs());
}

function setReleaseNotified(tag: unknown): void {
  if (!isReleaseTag(tag) || tag === settings.releaseNotified) return;
  settings.releaseNotified = tag;
  saveSettingsNow(); // on disk right away: the pop-up must not come back after a restart
  broadcast(IPC.prefsChanged, appPrefs());
}

function setSkin(id: unknown): void {
  if (typeof id !== 'string' || !SKIN_ID_RE.test(id) || id === settings.skin) return;
  settings.skin = id;
  saveSettingsNow(); // a user preference: on disk right away, so it survives any kind of exit
  broadcast(IPC.prefsChanged, appPrefs());
}

/** The user's skins: files in <userData>/skins (see skin-store.ts). */
const skinStore = (): SkinStore => new SkinStore(path.join(app.getPath('userData'), 'skins'));

// ---------------------------------------------------------------------------
// Uploads: Imgur opens in the browser. The in-app hosts return links to the originating chat.
// ---------------------------------------------------------------------------

interface ChatUploads {
  manual: UploadWindow;
  batches: Set<UploadWindow>;
}

const uploadsByChat = new WeakMap<ChatWindow, ChatUploads>();

function uploadsFor(from: ChatWindow): ChatUploads {
  const existing = uploadsByChat.get(from);
  if (existing) return existing;

  const manual = new UploadWindow({
    iconPath: ICON_PATH,
    onLinks: (urls) => deliverUploadLinks(from, urls, true),
  });
  const batches = new Set<UploadWindow>();
  const uploads = { manual, batches };
  uploadsByChat.set(from, uploads);
  from.win.once('closed', () => {
    manual.window?.destroy();
    for (const batch of batches) batch.window?.destroy();
  });
  return uploads;
}

function openUpload(from: ChatWindow | null = activeChatWindow()): void {
  if (!from) return;
  const host = uploadHost(settings.uploadHost);
  if (host.id === 'imgur') {
    void openExternalSafe(host.url).then((opened) => {
      if (!from.win.isDestroyed()) from.win.webContents.send(IPC.uploadBrowserOpen, opened);
    });
    return;
  }
  uploadsFor(from).manual.open(host, { litterboxExpiry: settings.litterboxExpiry });
}

/** Where pasted files wait for the upload window (paste-upload.ts). */
function pastedFilesFolder(): string {
  return path.join(app.getPath('userData'), 'pasted-uploads');
}

/** Images or videos pasted into a chat window's message box or dropped on it ("Upload pasted and dropped images and videos"). */
function uploadPasted(from: ChatWindow, value: unknown): void {
  const host = uploadHost(settings.uploadHost);
  if (!settings.pasteUpload || host.id === 'imgur') return;
  const files = checkPastedFiles(value);
  if (!files) return;
  let copies;
  try {
    copies = writePastedFiles(pastedFilesFolder(), files);
  } catch (err) {
    console.error('Could not keep the pasted files for the upload:', err);
    return;
  }
  const { batches } = uploadsFor(from);
  // A file input and captured responses belong to one batch and one composer.
  const batch = new UploadWindow(
    { iconPath: ICON_PATH, onLinks: (urls) => deliverUploadLinks(from, urls, false) },
    copies,
  );
  try {
    batch.open(host, { litterboxExpiry: settings.litterboxExpiry });
  } catch (err) {
    console.error('Could not open the pasted file upload window:', err);
    return;
  }
  const win = batch.window;
  if (!win) return;
  batches.add(batch);
  win.once('closed', () => batches.delete(batch));
}

function deliverUploadLinks(target: ChatWindow, urls: string[], focus: boolean): void {
  if (target.win.isDestroyed()) return;
  const safe = urls.filter((u) => parseUrl(u)?.protocol === 'https:').slice(0, 20);
  if (!safe.length) return;
  if (focus) focusWindow(target);
  target.win.webContents.send(IPC.uploadLinks, safe);
}

function showNotification(n: DesktopNotification, from: ChatWindow): void {
  const whisper = n.kind === 'whisper';
  if (whisper ? !settings.notifyWhispers : !settings.notifyMentions) return;
  // "Only from people I've tagged" (/tag).
  if ((whisper ? settings.notifyWhispersTaggedOnly : settings.notifyMentionsTaggedOnly) && !n.tagged) return;
  // Every window sees the same chat; one notification is enough.
  if (!notificationDedupe.accept(`${n.kind}\n${n.title}\n${n.body}`)) return;
  background.notify(n, (kind, nick, ref) => {
    const target = !from.win.isDestroyed() ? from : activeChatWindow();
    if (!target) return;
    focusWindow(target);
    target.win.webContents.send(IPC.notificationClick, { kind, nick, ref } satisfies NotificationClick);
  });
}

function attention(cw: ChatWindow): void {
  if (cw.win.isDestroyed() || cw.win.isFocused()) return;
  if (process.platform === 'darwin') app.dock?.bounce('informational');
  else cw.win.flashFrame(true);
}

/** The tray dot and badge: the most unread whispers any window has (they all see the same ones). */
function updateUnread(): void {
  const n = Math.max(0, ...liveChatWindows().map((c) => c.unread));
  if (process.platform !== 'win32') app.setBadgeCount(n);
  background?.setUnreadWhispers(n);
}

/** Zoom is shared: every chat window uses the same size. */
function setZoom(factor: number): void {
  const z = Math.round(Math.min(3, Math.max(0.5, factor)) * 10) / 10;
  if (z !== settings.zoomFactor) {
    settings.zoomFactor = z;
    saveSettingsNow();
  }
  for (const c of liveChatWindows()) c.win.webContents.setZoomFactor(z);
}

/** Menu commands act on the window in front. */
function sendMenuCommand(command: MenuCommand): void {
  const target = activeChatWindow();
  if (!target) {
    focusMainWindow();
    return;
  }
  focusWindow(target);
  target.win.webContents.send(IPC.menuCommand, command);
}

function notifyAuthChanged(): void {
  broadcast(IPC.authChanged);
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

/**
 * Sign-in providers that block embedded browsers on purpose (see
 * docs/PROTOCOL.md › Login). DGGr doesn't try to get around that (AGENTS.md
 * rule 8); it offers the system browser instead.
 */
const BLOCKING_PROVIDERS: { name: string; hosts: string[]; symptom: string }[] = [
  {
    name: 'Twitch',
    hosts: ['twitch.tv'],
    symptom: 'It shows "Your browser is not supported" before the password step.',
  },
  { name: 'Kick', hosts: ['kick.com'], symptom: 'Its bot protection usually stops the sign-in.' },
  // destiny.gg's X button goes through twitter.com, which redirects to x.com.
  { name: 'X', hosts: ['x.com', 'twitter.com'], symptom: "Its sign-in often won't finish inside an app." },
];

function blockingProvider(hostname: string): { name: string; symptom: string } | null {
  const host = hostname.toLowerCase();
  return BLOCKING_PROVIDERS.find((p) => p.hosts.some((h) => host === h || host.endsWith(`.${h}`))) ?? null;
}

function handoffGoogleLogin(): void {
  const owner = loginWindow;
  if (!owner || owner.isDestroyed()) return;
  // Defer closing until Chromium has cancelled the request or denied the popup.
  setImmediate(() => {
    if (loginWindow !== owner || owner.isDestroyed()) return;
    for (const win of BrowserWindow.getAllWindows()) {
      if (loginFlow.has(win.webContents.id)) win.destroy();
    }
    openCookieLogin('google');
    void openExternalSafe(BROWSER_LOGIN_URL);
  });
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
    // Twitch, Kick and X refuse sign-ins from embedded browsers. Offer
    // the system browser as soon as their page opens, instead of letting the
    // user run into the error.
    const provider = u && !offeredBrowser ? blockingProvider(u.hostname) : null;
    if (provider) {
      offeredBrowser = true;
      void hooks
        .messageBox(win, {
          type: 'info',
          buttons: ['Use session cookies', 'Try here anyway'],
          defaultId: 0,
          cancelId: 1,
          title: `${provider.name} sign-in`,
          message: `${provider.name} usually refuses sign-in inside apps.`,
          detail: `${provider.symptom} Sign in to destiny.gg in your normal browser instead, then copy two cookies into the app (the app shows you how).`,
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
  const parent = dialogParent();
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

function openCookieLogin(mode: 'manual' | 'key' | 'google' = 'manual'): void {
  if (cookieWindow && !cookieWindow.isDestroyed()) {
    cookieWindow.focus();
    return;
  }
  const parent = dialogParent();
  const win = new BrowserWindow({
    width: 560,
    height: 720,
    ...(parent ? { parent } : {}),
    resizable: false,
    minimizable: false,
    maximizable: false,
    title:
      mode === 'google'
        ? 'Finish Google sign-in'
        : mode === 'key'
          ? 'Log in with a login key'
          : 'Log in with session cookies',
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
  const parent = dialogParent();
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
  const parent = dialogParent();
  if (parent) await dialog.showMessageBox(parent, options);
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

/** The chat window that sent this, if it's a chat window showing the chat UI (any of them). */
function senderChatWindow(event: IpcMainEvent | IpcMainInvokeEvent): ChatWindow | null {
  if (!isAppUrl(event.senderFrame?.url ?? '')) return null;
  return chatWindowFor(event.sender);
}

function fromChatUi(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return senderChatWindow(event) !== null;
}

/** Tells the other chat windows that the skin files changed, so an edited skin looks the same everywhere. */
function skinsChangedBy(event: IpcMainInvokeEvent): void {
  for (const c of liveChatWindows()) if (c.win.webContents !== event.sender) c.win.webContents.send(IPC.skinsChanged);
}

function registerIpc(): void {
  ipcMain.on(IPC.menuReady, (event) => {
    const cw = senderChatWindow(event);
    if (cw && event.senderFrame === cw.win.webContents.mainFrame) cw.menuReady = true;
  });
  ipcMain.on(IPC.wsConnect, (event, url: unknown) => {
    const cw = senderChatWindow(event);
    if (cw && typeof url === 'string') void cw.socket.connect(url);
  });
  ipcMain.on(IPC.wsDisconnect, (event) => {
    senderChatWindow(event)?.socket.disconnect();
  });
  ipcMain.on(IPC.wsSend, (event, frame: unknown) => {
    const cw = senderChatWindow(event);
    if (cw && typeof frame === 'string' && frame.length <= 65536) cw.socket.send(frame);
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
  ipcMain.handle(IPC.composeDestinyReport, async (event, body: unknown) => {
    const url = fromChatUi(event) && reportMailto(body);
    if (!url || (process.platform === 'win32' && url.length > 2081)) return false;
    try {
      await hooks.openExternal(url);
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.on(IPC.openExternal, (event, url: unknown) => {
    if (fromChatUi(event) && typeof url === 'string') openExternalSafe(url);
  });
  ipcMain.handle(IPC.openXPost, (event, id: unknown) => {
    const chat = senderChatWindow(event);
    return chat && event.senderFrame === event.sender.mainFrame ? openXPost(chat.win, id) : false;
  });
  ipcMain.on(IPC.openDggPage, (event, url: unknown) => {
    if (fromChatUi(event) && typeof url === 'string') handleWindowOpen(url);
  });
  ipcMain.on(IPC.attention, (event) => {
    const cw = senderChatWindow(event);
    if (cw) attention(cw);
  });
  ipcMain.on(IPC.focusWindow, (event) => focusWindow(senderChatWindow(event)));
  ipcMain.on(IPC.uploadOpen, (event) => {
    const cw = senderChatWindow(event);
    if (cw) openUpload(cw);
  });
  ipcMain.on(IPC.uploadPaste, (event, files: unknown) => {
    const cw = senderChatWindow(event);
    if (cw) uploadPasted(cw, files);
  });
  ipcMain.on(IPC.prefsSetUploadHost, (event, id: unknown) => fromChatUi(event) && setUploadHost(id));
  ipcMain.on(IPC.prefsSetLitterboxExpiry, (event, id: unknown) => fromChatUi(event) && setLitterboxExpiry(id));
  ipcMain.on(IPC.prefsSetSkin, (event, id: unknown) => fromChatUi(event) && setSkin(id));
  ipcMain.on(IPC.prefsSetReleaseNotified, (event, tag: unknown) => fromChatUi(event) && setReleaseNotified(tag));
  ipcMain.handle(IPC.kickMuteSet, (event, id: unknown, name: unknown) => fromChatUi(event) && setKickMute(id, name));
  ipcMain.on(IPC.prefsSetExternalChats, (event, value: unknown) => fromChatUi(event) && setExternalChats(value));
  ipcMain.handle(IPC.copyText, async (event, text: unknown) => {
    // Bounded plain text such as a setup value or a user-reviewed report.
    if (!fromChatUi(event) || typeof text !== 'string' || text.length > MAX_REPORT_BODY) return false;
    // Awaited: this Electron version's clipboard calls may return a Promise.
    await clipboard.writeText(text);
    return true;
  });
  ipcMain.handle(IPC.externalStatusGet, (event) => (fromChatUi(event) ? [...externalStatus.values()] : []));
  ipcMain.handle(IPC.ngrokStatusGet, (event) => (fromChatUi(event) ? ngrok.status : null));
  ipcMain.handle(IPC.externalKeySet, async (event, field: unknown, value: unknown) =>
    fromChatUi(event) && isExternalKeyField(field) && EXTERNAL_SOURCES.includes(keyFieldSource(field))
      ? externalKeysChanged(await keyStore().set(field, value), keyFieldSource(field))
      : false,
  );
  const sourceArg = (v: unknown) => EXTERNAL_SOURCES.find((source) => source === v);
  ipcMain.handle(IPC.externalSignIn, async (event, source: unknown) => {
    const s = sourceArg(source);
    return fromChatUi(event) && s ? externalSignIn(s) : { ok: false, error: 'Unknown chat.' };
  });
  ipcMain.handle(IPC.externalSignInCancel, (event) => fromChatUi(event) && cancelExternalSignIn());
  ipcMain.handle(IPC.externalSignOut, (event, source: unknown) => {
    const s = sourceArg(source);
    return fromChatUi(event) && s ? externalSignOut(s) : false;
  });
  ipcMain.handle(IPC.externalSend, async (event, source: unknown, text: unknown) => {
    const s = sourceArg(source);
    if (!fromChatUi(event) || !s || typeof text !== 'string') return { ok: false, error: 'Unknown chat.' };
    return externalSend(s, text);
  });
  ipcMain.handle(IPC.externalModerate, async (event, source: unknown, line: unknown) => {
    const s = sourceArg(source);
    if (!fromChatUi(event) || !s || typeof line !== 'string') return { ok: false, error: 'Unknown chat.' };
    return externalModerate(s, line);
  });
  ipcMain.handle(IPC.externalKeysRemove, (event, source: unknown) => {
    if (!fromChatUi(event) || (source !== 'kick' && source !== 'youtube') || !keyStore().remove(source)) return false;
    if (signingIn === source) cancelExternalSignIn();
    externalAccountRemoved(source);
    if (EXTERNAL_SOURCES.includes(source)) reconcileExternalChats(source);
    return true;
  });
  ipcMain.handle(IPC.installRelease, (event, tag: unknown) => {
    if (!fromChatUi(event)) return { ok: false, message: 'Updates are only available from the chat window.' };
    if (isWindowsStore()) return { ok: false, message: 'This copy of DGGr is updated by the Microsoft Store.' };
    if (!releaseInstaller) return { ok: false, message: 'In-app installation is available in packaged DGGr releases.' };
    return releaseInstaller.install(tag);
  });
  ipcMain.handle(IPC.skinsList, (event) => (fromChatUi(event) ? skinStore().list() : []));
  ipcMain.handle(IPC.skinsSave, async (event, id: unknown, json: unknown) => {
    if (!fromChatUi(event)) return false;
    const ok = await skinStore().save(id, json);
    if (ok) skinsChangedBy(event);
    return ok;
  });
  ipcMain.handle(IPC.skinsRemove, async (event, id: unknown) => {
    if (!fromChatUi(event)) return false;
    const ok = await skinStore().remove(id);
    if (ok) skinsChangedBy(event);
    return ok;
  });
  ipcMain.handle(IPC.skinsExport, (event, fileName: unknown, json: unknown) => {
    const cw = senderChatWindow(event);
    return cw ? exportSkinFile(cw.win, fileName, json) : false;
  });
  ipcMain.handle(IPC.skinsImport, (event) => {
    const cw = senderChatWindow(event);
    return cw ? importSkinFile(cw.win) : { cancelled: true };
  });
  ipcMain.handle(IPC.skinsPickImage, (event, kind: unknown) => {
    const cw = senderChatWindow(event);
    return cw ? pickSkinImage(cw.win, kind) : { cancelled: true };
  });
  ipcMain.on(IPC.setUnread, (event, count: unknown) => {
    const cw = senderChatWindow(event);
    if (!cw || typeof count !== 'number' || !Number.isFinite(count)) return;
    const n = Math.max(0, Math.floor(count));
    if (n > cw.unread) attention(cw);
    cw.unread = n;
    updateUnread();
  });
  ipcMain.on(IPC.notify, (event, payload: Partial<DesktopNotification> | undefined) => {
    const cw = senderChatWindow(event);
    if (!cw || !payload || typeof payload !== 'object') return;
    showNotification(
      {
        kind: payload.kind === 'whisper' ? 'whisper' : 'mention',
        title: String(payload.title ?? ''),
        body: String(payload.body ?? ''),
        nick: typeof payload.nick === 'string' ? payload.nick : undefined,
        tagged: payload.tagged === true,
        ref: notificationRef(payload.ref),
      },
      cw,
    );
  });
  ipcMain.handle(IPC.prefsGet, (event) => (fromChatUi(event) ? appPrefs() : null));
  ipcMain.on(IPC.prefsSet, (event, key: unknown, value: unknown) => {
    if (fromChatUi(event) && typeof key === 'string' && typeof value === 'boolean') setPref(key as AppPrefKey, value);
  });
  ipcMain.handle(IPC.appInfo, (event) => {
    const cw = senderChatWindow(event);
    if (!cw) throw new Error('App info is only available to the chat window.');
    return {
      version: app.getVersion(),
      platform: process.platform,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      visible: cw.win.isVisible() && !cw.win.isMinimized(),
      updatesFromStore: isWindowsStore(),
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

/** View › Chat Sources: shown only to power users (Settings › Power user). */
function chatSourcesMenu(): MenuItemConstructorOptions[] {
  const chats = settings.externalChats;
  if (!chats.powerUser) return [];
  const set = (source: 'kick' | 'youtube', field: 'show' | 'send', on: boolean) =>
    setExternalChats({ ...chats, [source]: { ...chats[source], [field]: on } });
  const signedIn = keyStore().signedIn();
  return [
    {
      label: 'Chat Sources',
      submenu: [
        { label: 'destiny.gg (always shown)', type: 'checkbox', checked: true, enabled: false },
        ...EXTERNAL_SOURCES.flatMap((source): MenuItemConstructorOptions[] => [
          { type: 'separator' },
          {
            label: `Show ${SOURCE_LABELS[source]} Chat`,
            type: 'checkbox',
            checked: chats[source].show,
            click: (item) => set(source, 'show', item.checked),
          },
          {
            label: signedIn.includes(source)
              ? `Send Messages to ${SOURCE_LABELS[source]}`
              : `Send Messages to ${SOURCE_LABELS[source]} (sign in first)`,
            type: 'checkbox',
            checked: chats[source].send,
            enabled: chats[source].show,
            click: (item) => set(source, 'send', item.checked),
          },
        ]),
        { type: 'separator' },
        // The chat window handles the keys itself (it knows which chats can be sent to);
        // the user changes them in Settings › Power user.
        {
          label: 'Send to the Next Chat',
          accelerator: shortcutAccelerator(chats.shortcuts.nextChat),
          registerAccelerator: false,
          click: () => sendMenuCommand('send-next-chat'),
        },
        {
          label: 'Send to All Chats On/Off',
          accelerator: shortcutAccelerator(chats.shortcuts.allChats),
          registerAccelerator: false,
          click: () => sendMenuCommand('send-toggle-all'),
        },
        { type: 'separator' },
        { label: 'Other Chats Settings…', click: () => sendMenuCommand('open-settings') },
      ],
    },
    { type: 'separator' },
  ];
}

function buildMenu(): void {
  const isMac = process.platform === 'darwin';
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: isMac ? 'Account' : 'File',
      submenu: [
        { label: 'New Window', accelerator: 'CmdOrCtrl+Shift+N', click: () => void openNewWindow() },
        { type: 'separator' },
        { label: 'Log In…', click: () => openLoginWindow() },
        { label: 'Log In with Login Key…', click: () => openCookieLogin('key') },
        { label: 'Log In with Session Cookies… (for Twitch, Google, Kick, X)', click: () => openCookieLogin() },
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
          label: 'Upload Pasted and Dropped Images and Videos',
          type: 'checkbox',
          checked: settings.pasteUpload,
          click: (item) => setPref('pasteUpload', item.checked),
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
          label: startAtLoginLabel(),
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
        ...chatSourcesMenu(),
        { label: 'Chat Settings', accelerator: 'CmdOrCtrl+,', click: () => sendMenuCommand('open-settings') },
        { label: 'Skins…', click: () => sendMenuCommand('open-skins') },
        { label: 'Reconnect', accelerator: 'CmdOrCtrl+Shift+R', click: () => sendMenuCommand('reconnect') },
        {
          label: 'Reload App',
          accelerator: 'CmdOrCtrl+R',
          click: () => activeChatWindow()?.win.webContents.reload(),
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
            saveSettingsNow();
            for (const c of liveChatWindows()) c.win.setAlwaysOnTop(item.checked);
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
                  saveSettingsNow();
                  for (const c of liveChatWindows()) {
                    c.win.setAutoHideMenuBar(item.checked);
                    c.win.setMenuBarVisibility(!item.checked);
                  }
                },
              },
            ]),
        { type: 'separator' },
        { role: 'togglefullscreen' },
        {
          label: 'Toggle Developer Tools',
          accelerator: isMac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I',
          click: () => activeChatWindow()?.win.webContents.toggleDevTools(),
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
            const target = activeChatWindow();
            if (target?.menuReady) {
              focusWindow(target);
              target.win.webContents.send(IPC.menuCommand, 'open-about' satisfies MenuCommand);
              return;
            }
            const options: Electron.MessageBoxOptions = {
              type: 'info',
              title: 'About DGGr',
              message: `DGGr ${app.getVersion()}`,
              detail: `Desktop client for destiny.gg chat.\nElectron ${process.versions.electron} · Chromium ${process.versions.chrome}\n\n${FEEDBACK_NOTE}\n\nNot affiliated with destiny.gg.`,
            };
            const parent = dialogParent();
            if (parent) void dialog.showMessageBox(parent, options);
            else void dialog.showMessageBox(options);
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** "New Window" outside the app menu: the Windows taskbar jump list and the macOS Dock menu. */
function setupNewWindowShortcuts(): void {
  if (process.platform === 'darwin') {
    app.dock?.setMenu(Menu.buildFromTemplate([{ label: 'New Window', click: () => void openNewWindow() }]));
  } else if (process.platform === 'win32' && app.isPackaged) {
    // A portable build runs from a temporary copy; the task must start the .exe the user has.
    const program = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
    app.setUserTasks([
      {
        program,
        arguments: NEW_WINDOW_ARG,
        iconPath: process.execPath,
        iconIndex: 0,
        title: 'New Window',
        description: 'Open another DGGr chat window',
      },
    ]);
  }
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

app.on('second-instance', (_event, argv) => onSecondInstance(argv));

app.whenReady().then(() => {
  // Store policy: a Store copy is only updated through the Store, never replaced by a GitHub download.
  if (app.isPackaged && !isWindowsStore()) releaseInstaller = createDesktopInstaller();
  loadSettings();
  setupDggSession();
  setupAppSession();
  setupUploadSession(userAgent);
  clearPastedFiles(pastedFilesFolder());
  ensureWindowsShortcut(APP_ID);
  background = new Background({
    iconPath: ICON_PATH,
    show: () => focusMainWindow(),
    newWindow: () => void openNewWindow(),
    toggle: () => toggleMainWindow(),
    quit: () => quitApp(),
    menuState: () => appPrefs(),
    setPref: (key, value) => setPref(key, value),
    isWindowFocused: () => liveChatWindows().some((c) => c.win.isVisible() && c.win.isFocused()),
    onNotificationClick: (kind, nick, ref) =>
      activeChatWindow()?.win.webContents.send(IPC.notificationClick, { kind, nick, ref } satisfies NotificationClick),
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
  const startHidden = hasTray && launchedHidden();
  createChatWindow({ state: { bounds: settings.bounds, maximized: settings.maximized }, startHidden, main: true });
  // The other windows that were open last time come back too (rule 12).
  for (const state of settings.extraWindows) createChatWindow({ state, startHidden });
  lastFocused = chatWindows[0] ?? null;
  setupNewWindowShortcuts();
  reconcileExternalChats(); // power-user chats the user left on
  void loadAccountNames();

  if (process.env.PORTABLE_EXECUTABLE_FILE && process.argv.includes(PORTABLE_FAILURE_ARG)) {
    void dialog.showMessageBox({
      type: 'warning',
      title: 'DGGr update',
      message: 'The portable update could not finish.',
      detail:
        'The previous version has reopened. Close any other copies, check that the folder is writable, and try Update in Settings again.',
    });
  }
  powerMonitor.on('resume', () => broadcast(IPC.kickHistory, 'expire'));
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
      getMainWindow: primaryWindow,
      getMainSocket: () => chatWindows.find((c) => c.main)?.socket,
      getChatWindows: () => liveChatWindows().map((c) => c.win),
      openNewWindow: () => openNewWindow()?.win ?? null,
      onSecondInstance,
      getLoginWindow: () => loginWindow,
      openLoginWindow,
      openCookieLogin,
      getCookieWindow: () => cookieWindow,
      dggSession: () => dggSession,
      loginFlow,
      background: () => background,
      settings: () => settings,
      kickWebhookPort: () => kickServer.boundPort,
      deliverExternalMessages,
      youtubeChatCompiled: __DGGR_YOUTUBE_CHAT__,
      getUploadWindow: () => {
        for (const chat of chatWindows) {
          const uploads = uploadsByChat.get(chat);
          if (!uploads) continue;
          for (const upload of [uploads.manual, ...uploads.batches]) {
            const win = upload.window;
            if (win) return win;
          }
        }
        return null;
      },
      uploadSession: () => session.fromPartition(UPLOAD_PARTITION),
      deliverUploadLinks: (urls: string[]) => {
        const target = activeChatWindow();
        if (target) deliverUploadLinks(target, urls, true);
      },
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
  freezeWindowSet();
  persistAll();
  for (const c of liveChatWindows()) c.socket.disconnect();
  // Power-user chats. Kick's subscription stays if the quit is faster than its removal;
  // the next start reuses it, and Kick drops subscriptions whose webhook keeps failing.
  if (youtubeOwnTimer) clearTimeout(youtubeOwnTimer);
  youtubeReader?.stop();
  kickReader.stop();
  kickServer.stop();
  ngrok.stop();
});
