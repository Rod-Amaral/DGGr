import { PENDING_KEY, SETTINGS_KEY, type SettingsMap, type SettingValue } from './settings';

interface SettingsStorage {
  read<T>(key: string): T | null;
  write(key: string, value: unknown): void;
  remove(key: string): void;
}

type SettingsEntries = [string, SettingValue][];

/** Persists local edits immediately and sends the latest profile snapshot after any in-flight write. */
export class SettingsSync {
  private readyFor: number | null = null;
  private queued: { token: string; entries: SettingsEntries } | null = null;
  private inFlight: Promise<void> | null = null;
  private loadId = 0;
  private retryLoad: { userId: number; run: () => Promise<void> } | null = null;

  constructor(
    private readonly store: SettingsStorage,
    private readonly upload: (entries: SettingsEntries) => Promise<boolean>,
  ) {}

  cache(settings: SettingsMap): void {
    const cached = new Map(settings);
    cached.set('profilesettings', false);
    this.store.write(SETTINGS_KEY, [...cached]);
  }

  save(settings: SettingsMap, userId: number | null): void {
    this.cache(settings);
    if (userId === null) return;
    this.queue(settings, userId);
    // DGGr retries a failed profile read on the next edit, without writing an unread profile.
    if (this.retryLoad?.userId === userId) void this.retryLoad.run();
  }

  queue(settings: SettingsMap, userId: number): void {
    const token = `${Date.now()}-${Math.random()}`;
    this.store.write(PENDING_KEY, { user: userId, token });
    if (this.readyFor !== userId) return;
    this.queued = { token, entries: [...settings] };
    this.flush();
  }

  /** Stop unsent writes before a login change or profile reload. Their pending marker stays on disk. */
  pause(): Promise<void> | null {
    this.loadId += 1;
    this.retryLoad = null;
    this.readyFor = null;
    this.queued = null;
    return this.inFlight;
  }

  async load<T>(userId: number, read: () => Promise<T | null>, apply: (data: T) => void): Promise<void> {
    const lastWrite = this.pause();
    const loadId = this.loadId;
    // A read could otherwise see an older profile while a write is still landing.
    if (lastWrite) await lastWrite;
    if (loadId !== this.loadId) return;
    let data: T | null;
    try {
      data = await read();
    } catch {
      data = null;
    }
    if (loadId !== this.loadId) return;
    if (data === null) {
      this.retryLoad = { userId, run: () => this.load(userId, read, apply) };
      return;
    }
    apply(data);
  }

  resume(userId: number): void {
    this.readyFor = userId;
  }

  private flush(): void {
    if (this.inFlight || !this.queued) return;
    const { token, entries } = this.queued;
    this.queued = null;
    this.inFlight = this.send(token, entries).finally(() => {
      this.inFlight = null;
      this.flush();
    });
  }

  private async send(token: string, entries: SettingsEntries): Promise<void> {
    try {
      const ok = await this.upload(entries);
      if (ok && this.store.read<{ token?: string }>(PENDING_KEY)?.token === token) this.store.remove(PENDING_KEY);
    } catch {
      /* stays pending until a later save or profile reload */
    }
  }
}
