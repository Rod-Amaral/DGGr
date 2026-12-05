// App-only preferences in the Android app (AGENTS.md rule 12): kept in the web
// view's storage, written on every change, validated when read. `closeToTray`
// means "Stay connected in the background" here (off by default); start at
// login doesn't exist on Android, so it's always off.

import { DEFAULT_EXTERNAL_CHATS } from '../shared/external-chats';
import type { AppPrefs } from '../shared/ipc';
import { isReleaseTag } from '../renderer/core/releases';
import { SKIN_ID_RE } from '../shared/skin-files';
import { DEFAULT_LITTERBOX_EXPIRY, litterboxExpiry, uploadHost } from '../shared/uploads';

export const PREFS_KEY = 'dggr.android.prefs';

export const DEFAULT_ANDROID_PREFS: AppPrefs = {
  closeToTray: false,
  startAtLogin: false,
  // Off by default on Android, and only possible with "Stay connected in the background".
  notifyMentions: false,
  notifyWhispers: false,
  notifyMentionsTaggedOnly: false,
  notifyWhispersTaggedOnly: false,
  canStartAtLogin: false,
  uploadHost: 'femboy',
  litterboxExpiry: DEFAULT_LITTERBOX_EXPIRY,
  skin: 'default',
  emotesAsText: false,
  pasteUpload: false,
  releaseNotified: '',
  // Power-user chats are desktop only for now: always off here.
  externalChats: DEFAULT_EXTERNAL_CHATS,
  externalKeysSaved: [],
  externalAccounts: {},
};

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function loadPrefs(storage: StorageLike): AppPrefs {
  try {
    const raw: unknown = JSON.parse(storage.getItem(PREFS_KEY) ?? '{}');
    const saved = raw && typeof raw === 'object' ? (raw as Partial<AppPrefs>) : {};
    const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
    return {
      ...DEFAULT_ANDROID_PREFS,
      notifyMentions: bool(saved.notifyMentions, DEFAULT_ANDROID_PREFS.notifyMentions),
      notifyWhispers: bool(saved.notifyWhispers, DEFAULT_ANDROID_PREFS.notifyWhispers),
      closeToTray: bool(saved.closeToTray, DEFAULT_ANDROID_PREFS.closeToTray),
      notifyMentionsTaggedOnly: bool(saved.notifyMentionsTaggedOnly, false),
      notifyWhispersTaggedOnly: bool(saved.notifyWhispersTaggedOnly, false),
      uploadHost: uploadHost(saved.uploadHost).id,
      litterboxExpiry: litterboxExpiry(saved.litterboxExpiry),
      skin: typeof saved.skin === 'string' && SKIN_ID_RE.test(saved.skin) ? saved.skin : DEFAULT_ANDROID_PREFS.skin,
      emotesAsText: bool(saved.emotesAsText, false),
      pasteUpload: bool(saved.pasteUpload, false),
      releaseNotified: isReleaseTag(saved.releaseNotified) ? saved.releaseNotified : '',
    };
  } catch {
    return { ...DEFAULT_ANDROID_PREFS };
  }
}

export function savePrefs(storage: StorageLike, prefs: AppPrefs): void {
  try {
    storage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* storage unavailable: keep the in-memory value */
  }
}
