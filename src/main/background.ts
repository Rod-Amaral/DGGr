// Running in the background: tray icon, native notifications, start at login.

import { app, Menu, nativeImage, Notification, shell, Tray, type NativeImage } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { notificationRef, type DesktopNotification, type NotificationKind } from '../shared/ipc';
import { tarLauncherPath } from './tar-update';

export interface NotifyOptions {
  title: string;
  body: string;
}

/** Shows an OS notification and calls `onClick` when the user clicks it. */
export type Notifier = (options: NotifyOptions, onClick: () => void) => void;

export interface TrayMenuState {
  closeToTray: boolean;
  startAtLogin: boolean;
  canStartAtLogin: boolean;
  notifyMentions: boolean;
  notifyWhispers: boolean;
}

export interface BackgroundDeps {
  iconPath: string;
  /** Show and focus the chat window. */
  show(): void;
  /** Open another chat window. */
  newWindow(): void;
  /** Hide the window if it is focused, otherwise show it (tray click). */
  toggle(): void;
  quit(): void;
  menuState(): TrayMenuState;
  setPref(key: 'closeToTray' | 'startAtLogin' | 'notifyMentions' | 'notifyWhispers', value: boolean): void;
  isWindowFocused(): boolean;
  onNotificationClick(kind: NotificationKind, nick: string | undefined, ref: string | undefined): void;
}

const MAX_TEXT = 300;

export class Background {
  tray: Tray | null = null;
  /** Mentions/whispers notified since the window was last focused. */
  unseen = 0;
  unreadWhispers = 0;
  private icons: { normal: NativeImage; dot: NativeImage } | null = null;
  /** Live notifications; Electron drops click handlers of garbage-collected ones. */
  private active = new Set<Notification>();

  notifier: Notifier = (options, onClick) => {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: options.title, body: options.body, icon: this.deps.iconPath, silent: false });
    this.active.add(n);
    const drop = () => this.active.delete(n);
    n.on('click', () => {
      drop();
      onClick();
    });
    n.on('close', drop);
    n.on('failed', drop);
    n.show();
    // Forget it after a while even if the OS never reports close.
    setTimeout(drop, 10 * 60 * 1000).unref?.();
  };

  constructor(private readonly deps: BackgroundDeps) {}

  // --- tray --------------------------------------------------------------

  createTray(): boolean {
    if (this.tray) return true;
    try {
      this.icons = { normal: trayImage(this.deps.iconPath, false), dot: trayImage(this.deps.iconPath, true) };
      this.tray = new Tray(this.icons.normal);
    } catch (err) {
      console.error('Tray unavailable:', err);
      this.tray = null;
      return false;
    }
    this.tray.on('click', () => this.deps.toggle());
    this.tray.on('double-click', () => this.deps.show());
    this.refresh();
    return true;
  }

  /** Rebuilds the tray menu, icon and tooltip. */
  refresh(): void {
    if (!this.tray || !this.icons) return;
    const s = this.deps.menuState();
    const pending = this.unseen + this.unreadWhispers;
    this.tray.setImage(pending > 0 ? this.icons.dot : this.icons.normal);
    const parts: string[] = [];
    if (this.unseen > 0) parts.push(`${this.unseen} new notification${this.unseen === 1 ? '' : 's'}`);
    if (this.unreadWhispers > 0)
      parts.push(`${this.unreadWhispers} unread whisper${this.unreadWhispers === 1 ? '' : 's'}`);
    this.tray.setToolTip(parts.length ? `DGGr — ${parts.join(', ')}` : 'DGGr');
    const menu = Menu.buildFromTemplate([
      { label: 'Open DGGr', click: () => this.deps.show() },
      { label: 'New Window', click: () => this.deps.newWindow() },
      { type: 'separator' },
      {
        label: 'Notify When Mentioned',
        type: 'checkbox',
        checked: s.notifyMentions,
        click: (i) => this.deps.setPref('notifyMentions', i.checked),
      },
      {
        label: 'Notify on Whispers',
        type: 'checkbox',
        checked: s.notifyWhispers,
        click: (i) => this.deps.setPref('notifyWhispers', i.checked),
      },
      { type: 'separator' },
      {
        label: 'Keep Running When Closed',
        type: 'checkbox',
        checked: s.closeToTray,
        click: (i) => this.deps.setPref('closeToTray', i.checked),
      },
      {
        label: startAtLoginLabel(),
        type: 'checkbox',
        checked: s.startAtLogin,
        enabled: s.canStartAtLogin,
        click: (i) => this.deps.setPref('startAtLogin', i.checked),
      },
      { type: 'separator' },
      { label: 'Quit DGGr', click: () => this.deps.quit() },
    ]);
    this.tray.setContextMenu(menu);
  }

  /** PNG of the tray icon (2x), for tests and debugging. */
  iconPng(dot: boolean): Buffer | null {
    const img = dot ? this.icons?.dot : this.icons?.normal;
    return img ? img.toPNG({ scaleFactor: 2 }) : null;
  }

  destroy(): void {
    this.tray?.destroy();
    this.tray = null;
  }

  // --- notifications -----------------------------------------------------

  /** `onClick`: where a click goes (the window that asked); defaults to `deps.onNotificationClick`. */
  notify(
    n: DesktopNotification,
    onClick?: (kind: NotificationKind, nick: string | undefined, ref: string | undefined) => void,
  ): void {
    const title = String(n.title ?? '').slice(0, 120);
    const body = String(n.body ?? '').slice(0, MAX_TEXT);
    if (!title) return;
    const nick = typeof n.nick === 'string' && /^\w{1,32}$/.test(n.nick) ? n.nick : undefined;
    if (!this.deps.isWindowFocused()) {
      this.unseen += 1;
      this.refresh();
    }
    this.notifier({ title, body }, () => {
      this.deps.show();
      (onClick ?? this.deps.onNotificationClick)(n.kind, nick, notificationRef(n.ref));
    });
  }

  /** The window got focus: everything has been seen. */
  seen(): void {
    if (this.unseen === 0) return;
    this.unseen = 0;
    this.refresh();
  }

  setUnreadWhispers(count: number): void {
    if (count === this.unreadWhispers) return;
    this.unreadWhispers = count;
    this.refresh();
  }
}

// ---------------------------------------------------------------------------
// Tray images
// ---------------------------------------------------------------------------

/** The app icon at 16/32 px, optionally with a red "unread" dot. */
export function trayImage(iconPath: string, dot: boolean): NativeImage {
  const base = nativeImage.createFromPath(iconPath);
  const out = nativeImage.createEmpty();
  for (const [size, scaleFactor] of [
    [16, 1],
    [32, 2],
  ] as const) {
    let img = base.resize({ width: size, height: size, quality: 'best' });
    if (dot) img = withDot(img, size);
    out.addRepresentation({ scaleFactor, width: size, height: size, buffer: img.toPNG() });
  }
  return out;
}

function withDot(img: NativeImage, size: number): NativeImage {
  // toBitmap() is premultiplied BGRA on every desktop platform Electron supports.
  const buf = Buffer.from(img.toBitmap());
  const r = size * 0.3;
  const cx = size - r - 0.5;
  const cy = size - r - 0.5;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d > r + 1) continue;
      const i = (y * size + x) * 4;
      const ring = d > r - 0.6 * (size / 16); // thin dark outline for contrast
      const [b, g, rr] = ring ? [20, 20, 20] : [60, 60, 235];
      buf[i] = b;
      buf[i + 1] = g;
      buf[i + 2] = rr;
      buf[i + 3] = 255;
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

// ---------------------------------------------------------------------------
// Start at login
// ---------------------------------------------------------------------------

export const HIDDEN_ARG = '--hidden';

/**
 * Installed from the Microsoft Store (an MSIX package). Windows and the Store own updates, the login item and the
 * app's identity there, so the GitHub updater, the Run-key login item and our own shortcut/AUMID stay off.
 */
export function isWindowsStore(): boolean {
  return process.platform === 'win32' && process.windowsStore === true;
}

/**
 * Only an installed/packaged app has a stable executable to start. An MSIX app can't use the Run key (its
 * registry writes are private to the package); its manifest declares a startup task, off by default, that the
 * user turns on in Windows Settings › Apps › Startup.
 */
export function canStartAtLogin(): boolean {
  return app.isPackaged && !isWindowsStore();
}

export function startAtLoginLabel(): string {
  if (isWindowsStore()) return 'Start at Login (turn on in Windows Settings › Apps › Startup)';
  return canStartAtLogin() ? 'Start at Login' : 'Start at Login (installed app only)';
}

function executablePath(): string {
  if (process.platform === 'linux') return process.env.APPIMAGE || tarLauncherPath(process.execPath);
  // Portable Windows builds run from a temp folder; this is the real .exe.
  return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
}

function linuxAutostartFile(): string {
  const config = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(config, 'autostart', 'dggr.desktop');
}

export function setStartAtLogin(on: boolean): void {
  if (!canStartAtLogin()) return;
  const exe = executablePath();
  if (process.platform === 'win32' || process.platform === 'darwin') {
    app.setLoginItemSettings({ openAtLogin: on, path: exe, args: [HIDDEN_ARG] });
    return;
  }
  const file = linuxAutostartFile();
  if (on) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const quoted = `"${exe.replace(/(["`$\\])/g, '\\$1')}"`;
    fs.writeFileSync(
      file,
      `[Desktop Entry]\nType=Application\nName=DGGr\nComment=destiny.gg chat\nExec=${quoted} ${HIDDEN_ARG}\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`,
    );
  } else {
    fs.rmSync(file, { force: true });
  }
}

/** Was this launch started by the OS at login (start quietly in the tray)? */
export function launchedHidden(): boolean {
  if (process.argv.includes(HIDDEN_ARG)) return true;
  if (process.platform === 'darwin') {
    try {
      // macOS login items don't receive arguments; detect the login launch instead.
      return app.getLoginItemSettings().wasOpenedAtLogin === true;
    } catch {
      return false;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Windows notifications need a Start-menu shortcut with the app's AUMID
// ---------------------------------------------------------------------------

/**
 * The installer creates this shortcut. Portable/unpacked builds don't, and
 * Windows silently drops their notifications, so create one if it's missing.
 */
export function ensureWindowsShortcut(appId: string): void {
  // The Store package has its own Start entry and identity; notifications use those.
  if (process.platform !== 'win32' || !app.isPackaged || isWindowsStore()) return;
  const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'DGGr.lnk');
  const target = executablePath();
  try {
    if (fs.existsSync(lnk)) {
      const current = shell.readShortcutLink(lnk);
      if (current.appUserModelId === appId && fs.existsSync(current.target)) return;
    }
    shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'replace' : 'create', {
      target,
      appUserModelId: appId,
      description: 'DGGr',
      icon: target,
      iconIndex: 0,
    });
  } catch (err) {
    console.error('Could not create the Start menu shortcut for notifications:', err);
  }
}
