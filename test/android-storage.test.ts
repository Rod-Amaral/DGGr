import { afterEach, describe, expect, it, vi } from 'vitest';
import { DggNative } from '../src/android/native';
import { mirrorStorageWrites, restoreDurableStorage } from '../src/android/storage';

vi.mock('../src/android/native', () => ({
  DggNative: {
    storageGetAll: vi.fn(),
    storageSet: vi.fn(),
    storageRemove: vi.fn(),
    storageClear: vi.fn(),
  },
}));

function webStorage(initial: Record<string, string> = {}): Storage {
  const items = new Map(Object.entries(initial));
  const store: Storage = {
    get length() {
      return items.size;
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
  };
  vi.stubGlobal('window', { localStorage: store });
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('durable Android storage', () => {
  it('restores the latest values and deletions after an interrupted WebView flush', async () => {
    const pending = 'chat.settings.pending';
    const prefs = 'dggr.android.prefs';
    const store = webStorage({ [pending]: 'already uploaded', [prefs]: 'old prefs', 'chat.settings': 'legacy data' });
    vi.mocked(DggNative.storageGetAll).mockResolvedValue({
      items: { [prefs]: 'new prefs' },
      removed: [pending],
    });
    vi.mocked(DggNative.storageSet).mockResolvedValue();

    await restoreDurableStorage();

    expect(store.getItem(pending)).toBeNull();
    expect(store.getItem(prefs)).toBe('new prefs');
    expect(store.getItem('chat.settings')).toBe('legacy data');
    expect(DggNative.storageSet).toHaveBeenCalledExactlyOnceWith({ key: 'chat.settings', value: 'legacy data' });
  });

  it('preserves WebView settings if native storage is unavailable', async () => {
    const store = webStorage({ 'chat.settings': 'cached' });
    vi.mocked(DggNative.storageGetAll).mockRejectedValue(new Error('unavailable'));

    await restoreDurableStorage();

    expect(store.getItem('chat.settings')).toBe('cached');
    expect(DggNative.storageSet).not.toHaveBeenCalled();
  });

  it('mirrors both individual deletions and the keys still present when clearing', () => {
    vi.mocked(DggNative.storageRemove).mockResolvedValue();
    vi.mocked(DggNative.storageClear).mockResolvedValue();
    const store = webStorage({ draft: 'consumed', legacy: 'to clear' });
    mirrorStorageWrites();

    store.removeItem('draft');
    store.clear();

    expect(DggNative.storageRemove).toHaveBeenCalledExactlyOnceWith({ key: 'draft' });
    expect(DggNative.storageClear).toHaveBeenCalledExactlyOnceWith({ keys: ['legacy'] });
    expect(store.length).toBe(0);
  });
});
