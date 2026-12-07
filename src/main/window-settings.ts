import { isReleaseTag } from '../renderer/core/releases';
import { DEFAULT_EXTERNAL_CHATS, parseExternalChats, parseKickMutes, type KickMute } from '../shared/external-chats';
import type { AppPrefs } from '../shared/ipc';
import { SKIN_ID_RE } from '../shared/skin-files';
import { DEFAULT_LITTERBOX_EXPIRY, DEFAULT_UPLOAD_HOST, litterboxExpiry, uploadHost } from '../shared/uploads';
import { parseExtraWindows, type WindowState } from './window-set';

export interface WindowSettings extends Omit<AppPrefs, 'canStartAtLogin' | 'externalKeysSaved' | 'externalAccounts'> {
  kickMutes: KickMute[];
  /** The first chat window's position and size. */
  bounds: { x?: number; y?: number; width: number; height: number };
  maximized: boolean;
  /** Further chat windows that were open, reopened on the next start (window-set.ts). */
  extraWindows: WindowState[];
  alwaysOnTop: boolean;
  hideMenuBar: boolean;
  zoomFactor: number;
  /** The "still running in the tray" hint was shown once. */
  trayHintShown: boolean;
}

export const DEFAULT_SETTINGS: WindowSettings = {
  bounds: { width: 440, height: 860 },
  maximized: false,
  extraWindows: [],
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
  pasteUpload: false,
  releaseNotified: '',
  externalChats: DEFAULT_EXTERNAL_CHATS,
  kickMutes: [],
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

// Electron window coordinates and dimensions use signed 32-bit integers.
function isWindowInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= -2147483648 && value <= 2147483647;
}

export function parseWindowSettings(json = '{}'): WindowSettings {
  const settings = { ...DEFAULT_SETTINGS, bounds: { ...DEFAULT_SETTINGS.bounds }, extraWindows: [] as WindowState[] };
  let saved: Record<string, unknown>;
  try {
    saved = record(JSON.parse(json));
  } catch {
    return settings;
  }
  const { x, y, width, height } = record(saved.bounds);
  if (isWindowInteger(x)) settings.bounds.x = x;
  if (isWindowInteger(y)) settings.bounds.y = y;
  if (isWindowInteger(width) && width > 0) settings.bounds.width = width;
  if (isWindowInteger(height) && height > 0) settings.bounds.height = height;

  for (const key of [
    'maximized',
    'alwaysOnTop',
    'hideMenuBar',
    'closeToTray',
    'startAtLogin',
    'notifyMentions',
    'notifyWhispers',
    'notifyMentionsTaggedOnly',
    'notifyWhispersTaggedOnly',
    'trayHintShown',
    'emotesAsText',
    'pasteUpload',
  ] as const) {
    const value = saved[key];
    if (typeof value === 'boolean') settings[key] = value;
  }
  const { zoomFactor, skin, releaseNotified } = saved;
  if (typeof zoomFactor === 'number' && zoomFactor >= 0.5 && zoomFactor <= 3) settings.zoomFactor = zoomFactor;
  if (typeof skin === 'string' && SKIN_ID_RE.test(skin)) settings.skin = skin;
  if (isReleaseTag(releaseNotified)) settings.releaseNotified = releaseNotified;
  settings.uploadHost = uploadHost(saved.uploadHost).id;
  settings.litterboxExpiry = litterboxExpiry(saved.litterboxExpiry);
  settings.extraWindows = parseExtraWindows(saved.extraWindows);
  settings.externalChats = parseExternalChats(saved.externalChats);
  settings.kickMutes = parseKickMutes(saved.kickMutes);
  return settings;
}
