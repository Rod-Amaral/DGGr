// The user's own Kick and Google keys for the power-user chats (see
// src/shared/external-chats.ts). They are kept in <userData>/external-keys.json,
// each value encrypted with Electron's safeStorage (the system's credential
// store: DPAPI on Windows, Keychain on macOS, the secret service on Linux).
// Nothing is stored when encryption isn't available: never in plain text.
// Values only leave this module for the main process's own requests; the chat
// window only learns which fields are saved (AGENTS.md rule 9).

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
  available(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
}

type Saved = Partial<Record<ExternalKeyField, string>>;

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
    if (isExternalKeyField(field) && typeof value === 'string' && /^[A-Za-z0-9+/]+=*$/.test(value)) {
      saved[field] = value;
    }
  }
  return saved;
}

export class KeyStore {
  private saved: Saved;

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

  /** Which fields have a value (never the values). */
  savedFields(): ExternalKeyField[] {
    return EXTERNAL_KEY_FIELDS.filter((f) => this.saved[f] !== undefined);
  }

  /** Saves a key. False when it isn't plausible or can't be encrypted. */
  set(field: unknown, value: unknown): boolean {
    if (!isExternalKeyField(field)) return false;
    const trimmed = typeof value === 'string' ? value.trim() : value;
    if (!isPlausibleKey(field, trimmed) || !this.cipher.available()) return false;
    try {
      this.saved[field] = this.cipher.encrypt(trimmed).toString('base64');
    } catch {
      return false;
    }
    return this.write();
  }

  /** A saved key, for the main process's own requests; null if there is none or it can't be read. */
  get(field: ExternalKeyField): string | null {
    const value = this.saved[field];
    if (value === undefined || !this.cipher.available()) return null;
    try {
      return this.cipher.decrypt(Buffer.from(value, 'base64'));
    } catch {
      return null;
    }
  }

  /** Removes every key of one service. */
  remove(source: unknown): boolean {
    if (source !== 'kick' && source !== 'youtube') return false;
    for (const field of EXTERNAL_KEY_FIELDS) {
      if (keyFieldSource(field) === (source as ExternalSourceId)) delete this.saved[field];
    }
    return this.write();
  }

  private write(): boolean {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      // Owner-only where the platform supports it; the values are encrypted anyway.
      fs.writeFileSync(tmp, JSON.stringify(this.saved), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, this.file);
      return true;
    } catch (err) {
      console.error('Could not save the external chat keys:', (err as Error).message);
      return false;
    }
  }
}
