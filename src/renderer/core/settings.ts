// Adapted in part (settings defaults and profile-sync rules) from destinygg/chat-gui by destiny.gg,
// CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). See LICENSE.md.

// Chat settings. Keys and defaults match the official client so the settings
// that destiny.gg stores on the user's profile stay shared with the website.

export type SettingValue = string | number | boolean | unknown[] | null;
export type SettingsMap = Map<string, SettingValue>;

export const SETTINGS_DEFAULTS: ReadonlyMap<string, SettingValue> = new Map<string, SettingValue>(
  Object.entries({
    schemaversion: 2,
    showtime: false,
    showentireurl: false,
    hideflairicons: false,
    profilesettings: false,
    timestampformat: 'HH:mm',
    maxlines: 250,
    notificationwhisper: false,
    notificationhighlight: false,
    highlight: true,
    customhighlight: [],
    highlightnicks: [],
    taggednicks: [],
    taggednotes: [],
    showremoved: 0, // 0 = remove, 1 = <censored>, 2 = do nothing
    showhispersinchat: false,
    ignorenicks: [],
    favoriteemotes: [],
    focusmentioned: false,
    notificationtimeout: true,
    ignorementions: false,
    autocompletehelper: true,
    taggedvisibility: false,
    hidensfw: false,
    hidensfl: false,
    fontscale: 'auto',
    censorbadwords: false,
    disableanimations: false,
    previewallimages: false,
    collapsepolls: false,
  }),
);

/** Kept with the data but never decides what the user sees. */
const BOOKKEEPING = new Set(['schemaversion', 'profilesettings']);
/** Lists of [key, value] pairs merged by key. */
const PAIR_LISTS = new Set(['taggednicks', 'taggednotes']);

export const SETTINGS_KEY = 'chat.settings';
export const SYNCED_KEY = 'chat.settings.synced';
export const PENDING_KEY = 'chat.settings.pending';

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null;
}

export function isCustomized(key: string, value: unknown): boolean {
  return hasValue(value) && !sameValue(value, SETTINGS_DEFAULTS.get(key));
}

function unionList(key: string, server: unknown[], local: unknown[]): unknown[] {
  if (PAIR_LISTS.has(key)) {
    return [...new Map([...(local as [unknown, unknown][]), ...(server as [unknown, unknown][])])];
  }
  return [...new Set([...server, ...local])];
}

export function mergeSettings(server: SettingsMap, local: SettingsMap, legacy = false): SettingsMap {
  const merged: SettingsMap = new Map();
  for (const key of SETTINGS_DEFAULTS.keys()) {
    const serverValue = server.get(key);
    const localValue = local.get(key);
    if (BOOKKEEPING.has(key)) {
      if (hasValue(serverValue)) merged.set(key, serverValue!);
      else if (key === 'schemaversion' && isCustomized(key, localValue)) merged.set(key, localValue!);
      continue;
    }
    const isList = Array.isArray(SETTINGS_DEFAULTS.get(key));
    const serverSet = isCustomized(key, serverValue);
    const localSet = isCustomized(key, localValue);
    if (isList && serverSet && localSet) {
      merged.set(key, unionList(key, serverValue as unknown[], localValue as unknown[]));
    } else if (serverSet || (legacy && !isList && hasValue(serverValue))) {
      merged.set(key, serverValue!);
    } else if (localSet) {
      merged.set(key, localValue!);
    } else if (hasValue(serverValue)) {
      merged.set(key, serverValue!);
    }
  }
  return merged;
}

export function sameSettings(a: SettingsMap, b: SettingsMap): boolean {
  return [...SETTINGS_DEFAULTS.keys()]
    .filter((key) => !BOOKKEEPING.has(key))
    .every((key) => {
      const fallback = SETTINGS_DEFAULTS.get(key);
      return sameValue(a.get(key) ?? fallback, b.get(key) ?? fallback);
    });
}

function withDefaults(settings: SettingsMap): SettingsMap {
  return new Map([...SETTINGS_DEFAULTS].map(([key, fallback]) => [key, settings.get(key) ?? fallback]));
}

/**
 * Reconciles the profile copy (server) with this device's copy (local), the
 * same way the official client does, and says whether to upload the result.
 */
export function resolveSettings(
  server: SettingsMap,
  local: SettingsMap,
  { userId, syncedFor, pending }: { userId: number | null; syncedFor: unknown; pending: boolean },
): { settings: SettingsMap; upload: boolean } {
  if (hasValue(syncedFor) && syncedFor !== userId) {
    return { settings: withDefaults(server), upload: false };
  }
  if (syncedFor === userId && pending) {
    const settings = new Map(local);
    if (hasValue(server.get('profilesettings'))) settings.set('profilesettings', server.get('profilesettings')!);
    return { settings, upload: true };
  }
  if (syncedFor === userId && server.size > 0) {
    return { settings: server, upload: false };
  }
  const legacy = server.get('profilesettings') === true;
  const settings = mergeSettings(server, local, legacy);
  return { settings, upload: !sameSettings(settings, server) };
}

/** Upgrades settings saved by older official clients (schema 1 -> 2). */
export function upgradeSettings(settings: SettingsMap, oldVersion: number): void {
  if (oldVersion <= 1) {
    settings.set('showremoved', settings.get('showremoved') === true ? 1 : 0);
  }
}

// --- local storage --------------------------------------------------------

export const Store = {
  read<T = unknown>(key: string): T | null {
    try {
      const raw = window.localStorage.getItem(key);
      return raw === null ? null : (JSON.parse(raw) as T);
    } catch {
      return null;
    }
  },
  write(key: string, value: unknown): void {
    try {
      const v = value instanceof Map || value instanceof Set ? [...value] : value;
      window.localStorage.setItem(key, JSON.stringify(v));
    } catch {
      /* storage full or unavailable */
    }
  },
  remove(key: string): void {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  },
};
