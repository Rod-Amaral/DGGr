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
    if (userId !== null) this.queue(settings, userId);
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
    this.readyFor = null;
    this.queued = null;
    return this.inFlight;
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
