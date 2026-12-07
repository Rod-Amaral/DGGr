// The user's own Kick and Google keys for the power-user chats (see
// src/shared/external-chats.ts), and the sign-in tokens Kick and Google give
// DGGr. They are kept in <userData>/external-keys.json, each value encrypted
// with Electron's safeStorage (the system's credential store: DPAPI on
// Windows, Keychain on macOS, the secret service on Linux). Nothing is
// stored when encryption isn't available: never in plain text. Values only
// leave this module for the main process's own requests; the chat window
// only learns which keys are saved and which services are signed in
// (AGENTS.md rule 9).

import fs from 'node:fs';
import path from 'node:path';
import {
  EXTERNAL_KEY_FIELDS,
  isExternalKeyField,
  isPlausibleKey,
  keyFieldSource,
  type ExternalKeyField,
  type ExternalSourceId,
} from '../shared/external-chats';

export interface Cipher {
  available(): Promise<boolean>;
  encrypt(plain: string): Promise<Buffer>;
  /** `reencrypt`: the system's key changed; save the value again. */
  decrypt(data: Buffer): Promise<{ result: string; reencrypt: boolean }>;
}

/** What a sign-in leaves: kept encrypted as one JSON value per service. */
export interface StoredTokens {
  access: string;
  refresh: string;
  /** When `access` expires (ms since the epoch). */
  expires: number;
  /** The signed-in account's name, shown in Settings. */
  account: string;
}

type TokenField = 'kickTokens' | 'youtubeTokens';
type Field = ExternalKeyField | TokenField;
const TOKEN_FIELDS: Record<ExternalSourceId, TokenField> = { kick: 'kickTokens', youtube: 'youtubeTokens' };

function isField(value: string): value is Field {
  return isExternalKeyField(value) || value === 'kickTokens' || value === 'youtubeTokens';
}

function fieldSource(field: Field): ExternalSourceId {
  return field === 'kickTokens' ? 'kick' : field === 'youtubeTokens' ? 'youtube' : keyFieldSource(field);
}

type Saved = Partial<Record<Field, string>>;

/** The file's content, checked: only known fields with base64 values. */
export function parseKeyFile(json: string): Saved {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return {};
  }
  const saved: Saved = {};
  if (!raw || typeof raw !== 'object') return saved;
  for (const [field, value] of Object.entries(raw as Record<string, unknown>)) {
    if (isField(field) && typeof value === 'string' && /^[A-Za-z0-9+/]+=*$/.test(value)) saved[field] = value;
  }
  return saved;
}

export function parseTokens(json: string): StoredTokens | null {
  try {
    const t = JSON.parse(json) as Record<string, unknown>;
    if (typeof t.access !== 'string' || !t.access || typeof t.refresh !== 'string') return null;
    return {
      access: t.access,
      refresh: t.refresh,
      expires: typeof t.expires === 'number' ? t.expires : 0,
      account: typeof t.account === 'string' ? t.account.slice(0, 64) : '',
    };
  } catch {
    return null;
  }
}

export class KeyStore {
  private saved: Saved;
  private readonly revisions = new Map<Field, number>();
  private readonly tokenWrites = new Map<ExternalSourceId, Promise<boolean>>();

  constructor(
    private readonly file: string,
    private readonly cipher: Cipher,
  ) {
    let json = '{}';
    try {
      json = fs.readFileSync(file, 'utf8');
    } catch {
      /* no keys yet */
    }
    this.saved = parseKeyFile(json);
  }

  /** Which keys have a value (never the values). */
  savedFields(): ExternalKeyField[] {
    return EXTERNAL_KEY_FIELDS.filter((f) => this.saved[f] !== undefined);
  }

  /** Which services have a sign-in saved. */
  signedIn(): ExternalSourceId[] {
    return (Object.keys(TOKEN_FIELDS) as ExternalSourceId[]).filter((s) => this.saved[TOKEN_FIELDS[s]] !== undefined);
  }

  /** Saves a key. False when it isn't plausible, can't be encrypted, or can't be written. */
  async set(field: unknown, value: unknown): Promise<boolean> {
    if (!isExternalKeyField(field)) return false;
    const trimmed = typeof value === 'string' ? value.trim() : value;
    if (!isPlausibleKey(field, trimmed)) return false;
    return this.store(field, trimmed);
  }

  /** A saved key, for the main process's own requests; null if there is none or it can't be read. */
  get(field: ExternalKeyField): Promise<string | null> {
    return this.read(field);
  }

  /** Captures the sign-in a refresh belongs to, including while its network request is pending. */
  tokenRevision(source: ExternalSourceId): number {
    return this.revisions.get(TOKEN_FIELDS[source]) ?? 0;
  }

  async setTokens(source: ExternalSourceId, tokens: StoredTokens, signal?: AbortSignal): Promise<boolean> {
    const writing = this.store(TOKEN_FIELDS[source], JSON.stringify(tokens), signal);
    this.tokenWrites.set(source, writing);
    try {
      return await writing;
    } finally {
      if (this.tokenWrites.get(source) === writing) this.tokenWrites.delete(source);
    }
  }

  refreshTokens(source: ExternalSourceId, tokens: StoredTokens, revision: number): Promise<boolean> {
    return this.encryptAndSave(
      TOKEN_FIELDS[source],
      JSON.stringify(tokens),
      () => this.saved[TOKEN_FIELDS[source]] !== undefined && this.tokenRevision(source) === revision,
    );
  }

  async getTokens(source: ExternalSourceId): Promise<StoredTokens | null> {
    // The old blob is still on disk during encryption. A request starting now must not
    // refresh its grant using the replacement's revision.
    if (this.tokenWrites.has(source)) return null;
    const json = await this.read(TOKEN_FIELDS[source]);
    return json === null ? null : parseTokens(json);
  }

  /** Forgets a service's sign-in (its keys stay). */
  removeTokens(source: ExternalSourceId, expectedRevision?: number): boolean {
    if (expectedRevision !== undefined && this.tokenRevision(source) !== expectedRevision) return false;
    const next = { ...this.saved };
    const field = TOKEN_FIELDS[source];
    delete next[field];
    if (!this.write(next)) return false;
    this.invalidate(field);
    return true;
  }

  /** Removes every key of one service, and its sign-in. */
  remove(source: unknown): boolean {
    if (source !== 'kick' && source !== 'youtube') return false;
    const next = { ...this.saved };
    const fields = [...EXTERNAL_KEY_FIELDS, TOKEN_FIELDS[source]].filter((field) => fieldSource(field) === source);
    for (const field of fields) delete next[field];
    if (!this.write(next)) return false;
    // A first save for this service can still be waiting for the OS cipher.
    for (const field of fields) this.invalidate(field);
    return true;
  }

  private invalidate(field: Field): number {
    const revision = (this.revisions.get(field) ?? 0) + 1;
    this.revisions.set(field, revision);
    return revision;
  }

  private async store(field: Field, plain: string, signal?: AbortSignal): Promise<boolean> {
    const revision = this.invalidate(field);
    return this.encryptAndSave(field, plain, () => !signal?.aborted && this.revisions.get(field) === revision, true);
  }

  private async encryptAndSave(
    field: Field,
    plain: string,
    current: () => boolean,
    replacing = false,
  ): Promise<boolean> {
    try {
      if (!current() || !(await this.cipher.available())) return false;
      const value = (await this.cipher.encrypt(plain)).toString('base64');
      if (!current() || !this.write({ ...this.saved, [field]: value })) return false;
      // Reads may have started against the previous value while encryption was pending.
      if (replacing) this.invalidate(field);
      return true;
    } catch {
      return false;
    }
  }

  private async read(field: Field): Promise<string | null> {
    const value = this.saved[field];
    if (value === undefined) return null;
    const revision = this.revisions.get(field);
    const current = () => this.revisions.get(field) === revision && this.saved[field] === value;
    try {
      if (!(await this.cipher.available())) return null;
      const { result, reencrypt } = await this.cipher.decrypt(Buffer.from(value, 'base64'));
      if (this.revisions.get(field) !== revision) return null;
      if (reencrypt) void this.encryptAndSave(field, result, current);
      return result;
    } catch {
      return null;
    }
  }

  /** Writes the whole set; memory changes only once it's on disk, so the two never disagree. */
  private write(next: Saved): boolean {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      // Owner-only where the platform supports it; the values are encrypted anyway.
      fs.writeFileSync(tmp, JSON.stringify(next), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, this.file);
      this.saved = next;
      return true;
    } catch (err) {
      console.error('Could not save the external chat keys:', (err as Error).message);
      return false;
    }
  }
}
