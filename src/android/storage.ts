// Durable web storage on Android (AGENTS.md rule 12). The WebView writes
// localStorage to disk lazily, so a setting changed shortly before Android kills
// the app (or the user swipes it away) can be lost. Every localStorage write is
// mirrored to native app storage (written at once), and on start the native copy
// is restored before the chat client reads its settings.

import { DggNative } from './native';

export async function restoreDurableStorage(): Promise<void> {
  let snapshot: Awaited<ReturnType<typeof DggNative.storageGetAll>>;
  try {
    snapshot = await DggNative.storageGetAll();
  } catch {
    return; // no native copy available: keep what the WebView has
  }
  const { items, removed } = snapshot;
  const store = window.localStorage;
  // A native deletion can be newer than the WebView's copy of the value.
  for (const key of removed) store.removeItem(key);
  for (const [key, value] of Object.entries(items)) {
    if (typeof value === 'string' && store.getItem(key) !== value) store.setItem(key, value);
  }
  // First run with mirroring: copy what's only in the WebView.
  const existing = storageKeys(store).filter((key) => !Object.hasOwn(items, key));
  await Promise.allSettled(existing.map((key) => DggNative.storageSet({ key, value: store.getItem(key) ?? '' })));
}

function storageKeys(store: Storage): string[] {
  return Array.from({ length: store.length }, (_, index) => store.key(index)).filter((key) => key !== null);
}

/** Mirrors later localStorage writes to native storage. */
export function mirrorStorageWrites(): void {
  const store = window.localStorage;
  const setItem = store.setItem.bind(store);
  const removeItem = store.removeItem.bind(store);
  const clear = store.clear.bind(store);
  store.setItem = (key: string, value: string) => {
    setItem(key, value);
    void DggNative.storageSet({ key: String(key), value: String(value) }).catch(() => {});
  };
  store.removeItem = (key: string) => {
    removeItem(key);
    void DggNative.storageRemove({ key: String(key) }).catch(() => {});
  };
  store.clear = () => {
    const keys = storageKeys(store);
    clear();
    void DggNative.storageClear({ keys }).catch(() => {});
  };
}
