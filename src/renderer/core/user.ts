import type { UserData } from './protocol';

export const Roles = {
  ADMIN: 'ADMIN',
  MODERATOR: 'MODERATOR',
  HOST: 'HOST',
  POLLS: 'POLLS',
  PROTECTED: 'PROTECTED',
  BOT: 'BOT',
} as const;

export const SubTierFlairs: Record<number, string> = {
  1: 'flair13',
  2: 'flair1',
  3: 'flair3',
  4: 'flair8',
  5: 'flair42',
};

export class ChatUser {
  id: number | null = null;
  displayName = '';
  username = '';
  createdDate = '';
  features: string[] = [];
  roles: string[] = [];
  watching: { platform: string; id: string } | null = null;
  subscription: { tier: number; source?: string } | null = null;
  patreonMember = false;
  bio: string | null = null;
  gender: string | null = null;
  age: string | null = null;
  photo: string | null = null;

  constructor(user: string | UserData = '') {
    if (typeof user === 'string') {
      this.displayName = user;
      this.username = user.toLowerCase();
      return;
    }
    this.id = typeof user.id === 'number' ? user.id : null;
    this.displayName = String(user.nick ?? '');
    this.username = this.displayName.toLowerCase();
    this.createdDate = user.createdDate ?? '';
    this.features = Array.isArray(user.features) ? user.features.map(String) : [];
    this.roles = Array.isArray(user.roles) ? user.roles.map(String) : [];
    this.watching = user.watching ?? null;
    this.subscription = user.subscription ?? null;
    this.patreonMember = user.patreonMember ?? false;
    this.bio = user.bio ?? null;
    this.gender = user.gender ?? null;
    this.age = user.age ?? null;
    this.photo = user.photo ?? null;
  }

  /** Merge fields present in a fresher payload. */
  update(data: UserData): void {
    if ('features' in data && Array.isArray(data.features)) this.features = data.features.map(String);
    if ('roles' in data && Array.isArray(data.roles)) this.roles = data.roles.map(String);
    if ('createdDate' in data && typeof data.createdDate === 'string') this.createdDate = data.createdDate;
    if ('watching' in data) this.watching = data.watching ?? null;
    if ('subscription' in data) this.subscription = data.subscription ?? null;
    if ('patreonMember' in data) this.patreonMember = data.patreonMember ?? false;
    if ('photo' in data) this.photo = data.photo ?? null;
    if (typeof data.id === 'number') this.id = data.id;
    if (typeof data.nick === 'string' && data.nick.toLowerCase() === this.username) this.displayName = data.nick;
  }

  hasRole(role: string): boolean {
    return this.roles.includes(role);
  }

  hasAnyRoles(...roles: string[]): boolean {
    return roles.some((r) => this.roles.includes(r));
  }

  hasFeature(feature: string): boolean {
    return this.features.includes(feature);
  }

  /** Privileges come only from roles; features (flairs) are cosmetic. */
  hasModPowers(): boolean {
    return this.hasAnyRoles(Roles.ADMIN, Roles.MODERATOR);
  }

  isPrivileged(): boolean {
    return this.hasAnyRoles(Roles.MODERATOR, Roles.PROTECTED, Roles.ADMIN);
  }

  isBot(): boolean {
    return this.hasRole(Roles.BOT);
  }

  get subTier(): number {
    return this.subscription?.tier ?? 0;
  }

  isSubscriber(): boolean {
    return this.subTier > 0;
  }

  isSystem(): boolean {
    return this.id === -1;
  }

  equalWatching(embed: { platform: string; id: string } | null | undefined): boolean {
    return this.watching?.platform === embed?.platform && this.watching?.id === embed?.id;
  }
}
