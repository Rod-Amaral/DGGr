import { describe, expect, it } from 'vitest';
import { DEFAULT_ANDROID_PREFS, loadPrefs, PREFS_KEY, savePrefs } from '../src/android/prefs';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

describe('Android app preferences', () => {
  it('start from the defaults: no background connection unless chosen', () => {
    expect(loadPrefs(memoryStorage())).toEqual(DEFAULT_ANDROID_PREFS);
    expect(DEFAULT_ANDROID_PREFS.closeToTray).toBe(false);
    expect(DEFAULT_ANDROID_PREFS.notifyMentions).toBe(false);
    expect(DEFAULT_ANDROID_PREFS.notifyWhispers).toBe(false);
  });

  it('survive a save and reload (rule 12)', () => {
    const storage = memoryStorage();
    savePrefs(storage, {
      ...DEFAULT_ANDROID_PREFS,
      notifyWhispers: false,
      uploadHost: 'litterbox',
      litterboxExpiry: '24h',
      notifyWhispersTaggedOnly: true,
    });
    const again = loadPrefs(storage);
    expect(again.notifyWhispersTaggedOnly).toBe(true);
    expect(again.notifyMentionsTaggedOnly).toBe(false);
    expect(again.notifyWhispers).toBe(false);
    expect(again.uploadHost).toBe('litterbox');
    expect(again.litterboxExpiry).toBe('24h');
  });

  it('validate stored values and never enable desktop-only options', () => {
    const storage = memoryStorage({
      [PREFS_KEY]: JSON.stringify({
        notifyMentions: 'yes',
        uploadHost: 'evil',
        litterboxExpiry: '1y',
        closeToTray: true,
        startAtLogin: true,
      }),
    });
    const prefs = loadPrefs(storage);
    expect(prefs.notifyMentions).toBe(false); // invalid value -> default (off on Android)
    expect(prefs.uploadHost).toBe('femboy');
    expect(prefs.litterboxExpiry).toBe('1h');
    // "Stay connected in the background" is a real choice on Android; start at login isn't.
    expect(prefs.closeToTray).toBe(true);
    expect(prefs.startAtLogin).toBe(false);
    expect(prefs.canStartAtLogin).toBe(false);
  });

  it('fall back to the defaults for broken storage', () => {
    expect(loadPrefs(memoryStorage({ [PREFS_KEY]: '{not json' }))).toEqual(DEFAULT_ANDROID_PREFS);
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadPrefs(throwing)).toEqual(DEFAULT_ANDROID_PREFS);
    expect(() => savePrefs(throwing, DEFAULT_ANDROID_PREFS)).not.toThrow();
  });
});
