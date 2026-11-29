import { afterEach, describe, expect, it, vi } from 'vitest';
import { PENDING_KEY, SETTINGS_KEY, type SettingsMap, type SettingValue } from '../src/renderer/core/settings';
import { SettingsSync } from '../src/renderer/core/settings-sync';

function storage() {
  const values = new Map<string, string>();
  return {
    read: <T>(key: string): T | null => (values.has(key) ? (JSON.parse(values.get(key)!) as T) : null),
    write: (key: string, value: unknown) => values.set(key, JSON.stringify(value)),
    remove: (key: string) => values.delete(key),
  };
}

function deferred() {
  let resolve!: (ok: boolean) => void;
  const promise = new Promise<boolean>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

const highlights = (phrase: string): SettingsMap => new Map([['customhighlight', [phrase]]]);

describe('durable chat settings and profile writes', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('caches a committed highlight and marks it pending immediately, before the profile loads', () => {
    vi.useFakeTimers();
    const store = storage();
    const upload = vi.fn(async () => true);
    const sync = new SettingsSync(store, upload);
    sync.save(highlights('save now'), 7);

    expect(new Map(store.read<[string, SettingValue][]>(SETTINGS_KEY))).toEqual(
      new Map<string, unknown>([
        ['customhighlight', ['save now']],
        ['profilesettings', false],
      ]),
    );
    expect(store.read(PENDING_KEY)).toMatchObject({ user: 7 });
    expect(upload).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('writes the newest snapshot after an older save even if the newer request could finish first', async () => {
    vi.useFakeTimers();
    const store = storage();
    const older = deferred();
    const newer = deferred();
    const server: unknown[] = [];
    const responses = [older.promise, newer.promise];
    const upload = vi.fn(async (entries: [string, SettingValue][]) => {
      const ok = await responses.shift()!;
      server.push(new Map(entries).get('customhighlight'));
      return ok;
    });
    const sync = new SettingsSync(store, upload);
    sync.resume(7);
    sync.save(highlights('older'), 7);
    sync.save(highlights('intermediate'), 7);
    sync.save(highlights('newest'), 7);
    const pending = store.read(PENDING_KEY);

    newer.resolve(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(server).toEqual([]);
    expect(store.read(PENDING_KEY)).toEqual(pending);

    older.resolve(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(server).toEqual([['older'], ['newest']]);
    expect(store.read(PENDING_KEY)).toBeNull();
  });

  it('keeps a newer edit pending if its upload fails after an older success', async () => {
    vi.useFakeTimers();
    const store = storage();
    const older = deferred();
    const upload = vi.fn().mockReturnValueOnce(older.promise).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const sync = new SettingsSync(store, upload);
    sync.resume(7);
    sync.save(highlights('older'), 7);
    sync.save(highlights('newest'), 7);
    const pending = store.read(PENDING_KEY);
    older.resolve(true);
    await vi.advanceTimersByTimeAsync(0);

    expect(upload).toHaveBeenCalledTimes(2);
    expect(store.read(PENDING_KEY)).toEqual(pending);
    const cached = new Map(store.read<[string, SettingValue][]>(SETTINGS_KEY));
    await sync.pause();
    sync.resume(7);
    sync.queue(cached, 7);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.read(PENDING_KEY)).toBeNull();
  });

  it('drops unsent requests when the profile changes', async () => {
    vi.useFakeTimers();
    const store = storage();
    const older = deferred();
    const upload = vi.fn().mockReturnValueOnce(older.promise).mockResolvedValueOnce(true);
    const sync = new SettingsSync(store, upload);
    sync.resume(7);
    sync.save(highlights('first account'), 7);
    sync.save(highlights('queued on first account'), 7);

    const firstWrite = sync.pause();
    sync.save(highlights('second account'), 8);
    older.resolve(true);
    await firstWrite;
    expect(upload).toHaveBeenCalledTimes(1);
    expect(store.read(PENDING_KEY)).toMatchObject({ user: 8 });
    sync.resume(8);
    sync.queue(highlights('second account'), 8);
    await vi.advanceTimersByTimeAsync(0);
    expect(upload.mock.calls[1]?.[0]).toEqual([['customhighlight', ['second account']]]);
    expect(store.read(PENDING_KEY)).toBeNull();
  });
});
