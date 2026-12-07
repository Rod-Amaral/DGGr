// Reading a Kick chat with Kick's official public API and the user's own Kick
// app (power-user chats, see docs/ARCHITECTURE.md › Other chats).
//
// Kick only delivers chat as webhooks to a public HTTPS address, so the user
// runs a tunnel (Cloudflare Tunnel, ngrok) to DGGr's local listener
// (kick-webhook-server.ts) and enters the tunnel's address as their Kick app's
// webhook URL. DGGr:
// 1. gets an app access token (client credentials) from id.kick.com;
// 2. looks up the channel's broadcaster_user_id;
// 3. subscribes the app to `chat.message.sent` for that channel (or reuses
//    the subscription it already has);
// 4. accepts a delivery only when Kick's RSA signature over
//    `<message id>.<timestamp>.<body>` checks out against Kick's public key.
// Undocumented endpoints (Pusher, kick.com/api/v2) are never used.

import crypto from 'node:crypto';
import { normalizeExternalMessage, type ExternalChatMessage, type ExternalStatus } from '../shared/external-chats';
import type { ApiResponse } from './youtube-chat';

export const KICK_ID = 'https://id.kick.com';
export const KICK_API = 'https://api.kick.com/public/v1';
const CHAT_EVENT = 'chat.message.sent';

export interface KickRequest {
  method: 'GET' | 'POST' | 'DELETE';
  url: string;
  /** Sent as `Authorization: Bearer …`. */
  token?: string;
  /** Sent as application/x-www-form-urlencoded. */
  form?: Record<string, string>;
  /** Sent as application/json. */
  json?: unknown;
}

export interface KickDeps {
  request(req: KickRequest): Promise<ApiResponse>;
  onMessages(messages: ExternalChatMessage[]): void;
  onStatus(status: ExternalStatus): void;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
  now(): number;
  /** The local address the user's tunnel must forward to, for the status text. */
  listenAddress: string;
}

export interface KickStart {
  channel: string;
  clientId: string;
  clientSecret: string;
}

const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;
/** No delivery this long after subscribing: say what to check. */
const QUIET_HINT_MS = 3 * 60_000;
/** Deliveries older than this are treated as replays and dropped. */
const MAX_AGE_MS = 10 * 60_000;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record) : [];
}

/** Checks Kick's webhook signature (RSA PKCS#1 v1.5, SHA-256, base64). */
export function verifyKickSignature(
  publicKeyPem: string,
  messageId: string,
  timestamp: string,
  body: string,
  signature: string,
): boolean {
  if (!publicKeyPem || !messageId || !timestamp || !signature) return false;
  try {
    return crypto.verify(
      'sha256',
      Buffer.from(`${messageId}.${timestamp}.${body}`),
      { key: publicKeyPem, padding: crypto.constants.RSA_PKCS1_PADDING },
      Buffer.from(signature, 'base64'),
    );
  } catch {
    return false;
  }
}

const EMOTE_CODE = /\[emote:(\d{1,12}):([^\]\s]{1,64})\]/g;

/**
 * Kick writes emotes into the text as `[emote:123:Name]`. The line keeps the
 * name, as its own word (emotes often come back to back), and `kickEmotes`
 * says which names are emotes so the chat can show Kick's image.
 */
export function kickText(content: string): string {
  if (!content.includes('[emote:')) return content;
  return content.replace(EMOTE_CODE, ' $2 ').replace(/ {2,}/g, ' ').trim();
}

/** The emotes in a Kick message, by name (the first id wins), at most 50. */
export function kickEmotes(content: string): { name: string; id: string }[] {
  const found = new Map<string, string>();
  for (const [, id, name] of content.matchAll(EMOTE_CODE)) {
    if (!found.has(name!) && found.size < 50) found.set(name!, id!);
  }
  return [...found].map(([name, id]) => ({ name, id }));
}

/** A `chat.message.sent` payload as a chat line. */
export function kickMessage(payload: unknown): { broadcasterId: number | null; message: ExternalChatMessage | null } {
  const p = record(payload);
  const sender = record(p.sender);
  const broadcaster = record(p.broadcaster);
  const broadcasterId = broadcaster.user_id;
  const created = typeof p.created_at === 'string' ? Date.parse(p.created_at) : NaN;
  const color = record(sender.identity).username_color;
  return {
    broadcasterId: typeof broadcasterId === 'number' ? broadcasterId : null,
    message: normalizeExternalMessage({
      source: 'kick',
      id: p.message_id,
      channel: broadcaster.channel_slug,
      user: {
        id: sender.is_anonymous === true ? undefined : sender.user_id,
        name: sender.username,
        color: typeof color === 'string' ? color : null,
      },
      text: typeof p.content === 'string' ? kickText(p.content) : '',
      emotes: typeof p.content === 'string' ? kickEmotes(p.content) : [],
      timestamp: Number.isFinite(created) ? created : undefined,
    }),
  };
}

/** Kick's error text, from either OAuth (`error_description`) or the API (`message`). */
export function kickError(body: unknown): string {
  const b = record(body);
  const text = b.error_description ?? b.message ?? b.error;
  return typeof text === 'string' ? text : '';
}

/** Header lookup that ignores case (Node lowercases, tests may not). */
function header(headers: Record<string, string | string[] | undefined>, name: string): string {
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  const value = key === undefined ? undefined : headers[key];
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

export class KickChatReader {
  private run = 0;
  private timer: unknown = null;
  private hintTimer: unknown = null;
  private options: KickStart | null = null;
  private publicKey = '';
  private token: { value: string; expires: number; clientId: string } | null = null;
  private broadcasterId: number | null = null;
  /** A subscription this reader created, removed again when it stops. */
  private createdSubscription: string | null = null;
  /** Keep a restarted reader from reusing a subscription that is still being removed. */
  private subscriptionWork = Promise.resolve();
  private failures = 0;
  private receiving = false;
  private lastStatus = '';

  constructor(private readonly deps: KickDeps) {}

  get running(): boolean {
    return this.options !== null;
  }

  /** The channel being read, once looked up (sending goes to the same one). */
  get broadcaster(): number | null {
    return this.options ? this.broadcasterId : null;
  }

  /** Snapshot these together so a channel change cannot relabel a pending sent message. */
  get destination(): { id: number; channel: string } | null {
    if (!this.options || this.broadcasterId === null) return null;
    return { id: this.broadcasterId, channel: this.options.channel };
  }

  start(options: KickStart): void {
    this.stop();
    this.options = options;
    const run = ++this.run;
    this.status('connecting', 'Connecting to Kick…');
    void this.setUp(run);
  }

  /** Stops reading and removes the subscription it created (best effort). */
  stop(): void {
    const options = this.options;
    const created = this.createdSubscription;
    this.run++;
    this.options = null;
    this.broadcasterId = null;
    this.createdSubscription = null;
    this.failures = 0;
    this.receiving = false;
    this.lastStatus = '';
    for (const t of [this.timer, this.hintTimer]) if (t !== null) this.deps.clearTimer(t);
    this.timer = null;
    this.hintTimer = null;
    if (options && created) this.queueSubscriptionWork(() => this.unsubscribe(options, created));
  }

  /**
   * One webhook delivery. Returns the HTTP status to answer with: 401 when
   * the signature doesn't check out, 200 otherwise (Kick unsubscribes
   * webhooks that keep failing, so deliveries we don't want are still acknowledged).
   */
  handleWebhook(headers: Record<string, string | string[] | undefined>, body: string): number {
    const id = header(headers, 'Kick-Event-Message-Id');
    const timestamp = header(headers, 'Kick-Event-Message-Timestamp');
    const signature = header(headers, 'Kick-Event-Signature');
    if (!verifyKickSignature(this.publicKey, id, timestamp, body, signature)) return 401;
    if (!this.options || header(headers, 'Kick-Event-Type') !== CHAT_EVENT) return 200;
    const sent = Date.parse(timestamp);
    if (Number.isFinite(sent) && this.deps.now() - sent > MAX_AGE_MS) return 200;
    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      return 200;
    }
    const { broadcasterId, message } = kickMessage(payload);
    if (broadcasterId === null || broadcasterId !== this.broadcasterId || !message) return 200;
    if (!this.receiving) {
      this.receiving = true;
      if (this.hintTimer !== null) this.deps.clearTimer(this.hintTimer);
      this.hintTimer = null;
      this.status('live', `Receiving the chat of ${this.options.channel} on Kick.`);
    }
    message.channel ??= this.options.channel;
    this.deps.onMessages([message]);
    return 200;
  }

  private status(state: ExternalStatus['state'], detail: string): void {
    const key = `${state}|${detail}`;
    if (key === this.lastStatus) return;
    this.lastStatus = key;
    this.deps.onStatus({ source: 'kick', state, detail });
  }

  private later(run: number, ms: number, step: () => Promise<void>): void {
    if (run !== this.run) return;
    this.timer = this.deps.setTimer(() => {
      this.timer = null;
      if (run === this.run) void step();
    }, ms);
  }

  private async call(run: number | null, req: KickRequest): Promise<ApiResponse | null> {
    let response: ApiResponse;
    try {
      response = await this.deps.request(req);
    } catch {
      response = { status: 0, body: null };
    }
    return run === null || run === this.run ? response : null;
  }

  private queueSubscriptionWork(work: () => Promise<void>): void {
    this.subscriptionWork = this.subscriptionWork.then(work);
  }

  /** Network trouble, rate limits and server errors: try the whole set-up again, waiting longer each time. */
  private retry(run: number, why: string): void {
    this.failures++;
    const ms = Math.min(RETRY_MIN_MS * 2 ** (this.failures - 1), RETRY_MAX_MS);
    this.status('waiting', `${why} Trying again in ${Math.round(ms / 1000)} seconds.`);
    this.later(run, ms, () => this.setUp(run));
  }

  private transient(response: ApiResponse): boolean {
    return response.status === 0 || response.status === 429 || response.status >= 500;
  }

  private async appToken(run: number | null, options: KickStart): Promise<ApiResponse | string | null> {
    if (this.token && this.token.clientId === options.clientId && this.token.expires > this.deps.now() + 60_000) {
      return this.token.value;
    }
    const response = await this.call(run, {
      method: 'POST',
      url: `${KICK_ID}/oauth/token`,
      form: { grant_type: 'client_credentials', client_id: options.clientId, client_secret: options.clientSecret },
    });
    if (!response) return null;
    const b = record(response.body);
    if (response.status !== 200 || typeof b.access_token !== 'string') return response;
    const seconds = typeof b.expires_in === 'number' ? b.expires_in : 3600;
    this.token = { value: b.access_token, expires: this.deps.now() + seconds * 1000, clientId: options.clientId };
    return b.access_token;
  }

  private async setUp(run: number): Promise<void> {
    const options = this.options;
    if (!options) return;

    if (!this.publicKey) {
      const res = await this.call(run, { method: 'GET', url: `${KICK_API}/public-key` });
      if (!res) return;
      const pem = record(record(res.body).data).public_key;
      if (res.status !== 200 || typeof pem !== 'string' || !pem.includes('PUBLIC KEY')) {
        return this.retry(run, 'Couldn’t get Kick’s signing key.');
      }
      this.publicKey = pem;
    }

    const token = await this.appToken(run, options);
    if (token === null) return;
    if (typeof token !== 'string') {
      if (this.transient(token)) return this.retry(run, 'Can’t reach Kick.');
      this.status('error', 'Kick didn’t accept your client ID or secret. Check them in Settings › Power user.');
      this.options = null;
      return;
    }

    const channel = await this.call(run, {
      method: 'GET',
      url: `${KICK_API}/channels?slug=${encodeURIComponent(options.channel)}`,
      token,
    });
    if (!channel || run !== this.run) return;
    if (this.transient(channel)) return this.retry(run, 'Can’t reach Kick.');
    const id = list(record(channel.body).data)[0]?.broadcaster_user_id;
    if (channel.status !== 200 || typeof id !== 'number') {
      this.status(
        'error',
        `Kick channel “${options.channel}” wasn’t found. Check the channel in Settings › Power user.`,
      );
      this.options = null;
      return;
    }
    this.broadcasterId = id;
    this.queueSubscriptionWork(() => this.subscribe(run, options, id, token));
  }

  private async subscribe(run: number, options: KickStart, id: number, token: string): Promise<void> {
    if (run !== this.run) return;
    const existing = await this.call(run, {
      method: 'GET',
      url: `${KICK_API}/events/subscriptions?broadcaster_user_id=${id}`,
      token,
    });
    if (!existing || run !== this.run) return;
    if (this.transient(existing)) return this.retry(run, 'Can’t reach Kick.');
    const has = list(record(existing.body).data).some(
      (s) =>
        (s.event ?? s.name) === CHAT_EVENT && (s.broadcaster_user_id === undefined || s.broadcaster_user_id === id),
    );
    if (!has) {
      // Even if this run stops during the request, we need the ID to clean up what it created.
      const created = await this.call(null, {
        method: 'POST',
        url: `${KICK_API}/events/subscriptions`,
        token,
        json: { broadcaster_user_id: id, events: [{ name: CHAT_EVENT, version: 1 }], method: 'webhook' },
      });
      if (!created) return;
      const result = list(record(created.body).data)[0] ?? {};
      const subscriptionId =
        created.status >= 200 && created.status < 300 && typeof result.subscription_id === 'string' && !result.error
          ? result.subscription_id
          : null;
      if (run !== this.run) {
        if (subscriptionId !== null) await this.unsubscribe(options, subscriptionId);
        return;
      }
      if (this.transient(created)) return this.retry(run, 'Can’t reach Kick.');
      if (subscriptionId === null) {
        const why = (typeof result.error === 'string' && result.error) || kickError(created.body) || 'no reason given';
        this.status(
          'error',
          `Kick refused the chat subscription (${why}). Check that your Kick app has the “Subscribe to events” scope and webhooks turned on.`,
        );
        this.options = null;
        return;
      }
      this.createdSubscription = subscriptionId;
    }

    this.failures = 0;
    this.status(
      'waiting',
      `Subscribed to ${options.channel}. Waiting for Kick to deliver messages through your tunnel to ${this.deps.listenAddress}.`,
    );
    this.hintTimer = this.deps.setTimer(() => {
      this.hintTimer = null;
      if (run !== this.run || this.receiving) return;
      this.status(
        'waiting',
        `No Kick messages yet. If ${options.channel}’s chat is active, check that your tunnel is running and forwards to ${this.deps.listenAddress}, and that your Kick app’s webhook URL is the tunnel’s https address.`,
      );
    }, QUIET_HINT_MS);
  }

  private async unsubscribe(options: KickStart, subscriptionId: string): Promise<void> {
    const token = await this.appToken(null, options);
    if (typeof token !== 'string') return;
    await this.call(null, {
      method: 'DELETE',
      url: `${KICK_API}/events/subscriptions?id=${encodeURIComponent(subscriptionId)}`,
      token,
    });
  }
}
