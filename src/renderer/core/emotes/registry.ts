import type { ChatUser } from '../user';

export interface EmoteImage {
  url: string;
  width: number;
  height: number;
  mime?: string;
}

/**
 * One emote, from any provider. `render: 'css'` emotes are drawn by a
 * stylesheet keyed on the `.emote.<prefix>` class (how destiny.gg ships its
 * emotes, animations and combos); `render: 'image'` emotes are drawn from
 * `image` by the client itself.
 */
export interface Emote {
  prefix: string;
  provider: string;
  render: 'css' | 'image';
  image: EmoteImage | null;
  minimumSubTier: number;
  patreonOnly: boolean;
  creator: string;
  twitch: boolean;
}

export interface EmoteProvider {
  readonly id: string;
  /** Returns the provider's emotes; called on start and when assets refresh. */
  load(): Promise<Emote[]>;
  /** Stylesheets the provider's emotes need (loaded into the page). */
  stylesheets(): string[];
}

/** Holds every provider's emotes. Later providers override earlier ones. */
export class EmoteRegistry {
  private providers: EmoteProvider[] = [];
  private byProvider = new Map<string, Emote[]>();
  private loadedProviders = new Set<string>();
  private loadId = 0;
  private map = new Map<string, Emote>();
  private ordered: Emote[] = [];
  private disabled = new Set<string>();
  private usableCache = new Map<string, Set<string>>();
  tiers: number[] = [];
  version = 0;

  addProvider(provider: EmoteProvider): void {
    this.providers = this.providers.filter((p) => p.id !== provider.id);
    this.providers.push(provider);
    this.loadedProviders.delete(provider.id);
  }

  getProviders(): readonly EmoteProvider[] {
    return this.providers;
  }

  /** Whether the provider's latest load succeeded, even if a failed refresh left old emotes visible. */
  hasLoadedProvider(id: string): boolean {
    return this.loadedProviders.has(id);
  }

  /** (Re)loads every provider. A failing provider keeps its last emotes. */
  async loadAll(): Promise<void> {
    const loadId = ++this.loadId;
    await Promise.all(
      this.providers.map(async (p) => {
        try {
          const emotes = await p.load();
          if (loadId !== this.loadId) return;
          this.byProvider.set(p.id, emotes);
          this.loadedProviders.add(p.id);
        } catch (err) {
          if (loadId !== this.loadId) return;
          this.loadedProviders.delete(p.id);
          console.warn(`emote provider ${p.id} failed`, err);
        }
      }),
    );
    if (loadId === this.loadId) this.rebuild();
  }

  setProviderEmotes(providerId: string, emotes: Emote[]): void {
    this.byProvider.set(providerId, emotes);
    this.rebuild();
  }

  /** Emote prefixes the user chose to show as plain text. */
  setDisabled(prefixes: Iterable<string>): void {
    this.disabled = new Set(prefixes);
    this.rebuild();
  }

  private rebuild(): void {
    this.map = new Map();
    for (const p of this.providers) {
      for (const e of this.byProvider.get(p.id) ?? []) {
        if (!e.prefix || /\s/.test(e.prefix) || this.disabled.has(e.prefix)) continue;
        this.map.set(e.prefix, e);
      }
    }
    this.ordered = [...this.map.values()];
    this.tiers = [...new Set(this.ordered.map((e) => e.minimumSubTier))].sort((a, b) => a - b);
    this.usableCache.clear();
    this.version += 1;
  }

  get all(): readonly Emote[] {
    return this.ordered;
  }

  get prefixes(): string[] {
    return this.ordered.map((e) => e.prefix);
  }

  has(prefix: string): boolean {
    return this.map.has(prefix);
  }

  get(prefix: string): Emote | undefined {
    return this.map.get(prefix);
  }

  /** Same rule as the website: privileged users get all, others by tier / Patreon. */
  canUse(user: ChatUser | null, emote: Emote): boolean {
    if (!user || user.isPrivileged()) return true;
    return emote.patreonOnly ? user.patreonMember : emote.minimumSubTier <= user.subTier;
  }

  /** Prefixes the user can use; `null` user means "system" (all emotes). */
  usableBy(user: ChatUser | null): Set<string> {
    const key = !user || user.isPrivileged() ? '*' : `${user.subTier}|${user.patreonMember ? 1 : 0}`;
    let set = this.usableCache.get(key);
    if (!set) {
      set = new Set(this.ordered.filter((e) => this.canUse(user, e)).map((e) => e.prefix));
      this.usableCache.set(key, set);
    }
    return set;
  }

  canUserUseEmote(user: ChatUser | null, text: string): boolean {
    const emote = this.map.get(text);
    return !!emote && this.canUse(user, emote);
  }

  prefixesForTier(tier: number): string[] {
    return this.ordered.filter((e) => e.minimumSubTier === tier && !e.patreonOnly).map((e) => e.prefix);
  }

  get patreonPrefixes(): string[] {
    return this.ordered.filter((e) => e.patreonOnly).map((e) => e.prefix);
  }
}
