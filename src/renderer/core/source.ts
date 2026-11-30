// Adapted in part (reconnect backoff) from destinygg/chat-gui by destiny.gg,
// CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). See LICENSE.md.

import type { WsEvent } from '../../shared/ipc';
import { Emitter } from './emitter';
import { buildFrame, parseFrame } from './protocol';

/** A socket must stay open this long before it counts as healthy. */
const STABLE_CONNECTION_MS = 5000;
const RETRY_WINDOW_MS = 3000;
const RETRY_WINDOW_CAP_MS = 60_000;
const RETRY_MIN_MS = 500;
const GOING_AWAY_SPREAD_MS = 1000;

export interface Transport {
  connect(url: string): void;
  disconnect(): void;
  send(frame: string): void;
  onEvent(listener: (event: WsEvent) => void): () => void;
}

export type SourceEvents = {
  CONNECTING: string;
  OPEN: undefined;
  /** Milliseconds until the next retry; 0 = no countdown shown. */
  CLOSE: number;
  SOCKETERROR: string;
  /** Every server event, before its specific listeners. */
  DISPATCH: { event: string; data: unknown };
  /** Any server event by name (e.g. 'MSG'). */
  EVENT: { event: string; data: unknown };
};

/**
 * The destiny.gg chat connection: reconnects with the same backoff the
 * website uses and turns frames into events.
 */
export class DggSource extends Emitter<SourceEvents> {
  private url = '';
  private connected = false;
  private connectedAt: number | null = null;
  private retryAttempts = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private connectionId = 0;
  private phase: 'closed' | 'preparing' | 'transport' = 'closed';
  /** connect() was called and disconnect() wasn't: the chat wants a connection. */
  private wanted = false;
  private online = true;
  /** Connection attempts handed to the transport (self-tests count reconnects with it). */
  attempts = 0;
  retryOnDisconnect = true;
  /** Called before every (re)connect; may refresh the URL/session. */
  beforeConnect: ((isCurrent: () => boolean) => Promise<string | void>) | null = null;
  private handlers = new Map<string, Set<(data: unknown) => void>>();

  constructor(
    private readonly transport: Transport,
    private readonly random: () => number = Math.random,
  ) {
    super();
    transport.onEvent((e) => this.onTransport(e));
  }

  /** Subscribe to one server event, e.g. source.handle('MSG', ...). */
  handle(event: string, handler: (data: unknown) => void): void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler);
  }

  isConnected(): boolean {
    return this.connected;
  }

  /** A connection is being prepared or opened (not yet open). */
  isConnecting(): boolean {
    return this.phase !== 'closed' && !this.connected;
  }

  isOnline(): boolean {
    return this.online;
  }

  /**
   * The device's network state, where the platform reports it (Android).
   * DGGr deviation: the website keeps retrying while offline. Here, offline
   * means no retries, because each one would fetch the client config and open
   * a socket for nothing (on a phone in the background, for hours). Back
   * online, it connects once, straight away, if the chat wanted a connection.
   */
  setOnline(online: boolean): void {
    if (online === this.online) return;
    this.online = online;
    if (!online) {
      if (this.retryTimer === null) return;
      this.clearRetry();
      this.emit('CLOSE', 0);
      return;
    }
    if (this.wanted && this.retryOnDisconnect && this.phase === 'closed' && !this.connected) {
      this.retryAttempts = 0;
      void this.connect();
    }
  }

  async connect(url?: string): Promise<void> {
    const id = ++this.connectionId;
    const isCurrent = () => id === this.connectionId;
    if (url) this.url = url;
    this.phase = 'preparing';
    this.connected = false;
    this.connectedAt = null;
    this.clearRetry();
    this.retryOnDisconnect = true;
    this.wanted = true;
    let next: string | void = undefined;
    if (this.beforeConnect) {
      try {
        next = await this.beforeConnect(isCurrent);
      } catch {
        /* keep the previous url */
      }
    }
    if (!isCurrent()) return;
    if (next) this.url = next;
    this.retryAttempts += 1;
    this.attempts += 1;
    this.phase = 'transport';
    this.transport.connect(this.url);
  }

  /** Close without retrying. */
  disconnect(): void {
    const wasActive = this.phase !== 'closed' || this.retryTimer !== null;
    this.connectionId += 1;
    this.retryOnDisconnect = false;
    this.wanted = false;
    this.clearRetry();
    this.markClosed();
    this.transport.disconnect();
    // Both transports close silently on request.
    if (wasActive) this.emit('CLOSE', 0);
  }

  send(event: string, data: unknown): boolean {
    if (!this.connected) {
      this.dispatch('ERR', { description: 'notconnected' });
      return false;
    }
    this.transport.send(buildFrame(event, data));
    return true;
  }

  /** Replays a raw frame (used for HISTORY). */
  dispatchRaw(raw: string): void {
    const { event, data } = parseFrame(raw);
    this.dispatch(event, data);
  }

  dispatch(event: string, data: unknown): void {
    this.emit('DISPATCH', { event, data });
    this.emit('EVENT', { event, data });
    for (const handler of [...(this.handlers.get(event) ?? [])]) {
      try {
        handler(data);
      } catch (err) {
        console.error(`handler for ${event} failed`, err);
      }
    }
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  retryDelay(): number {
    const windowMs = Math.min(RETRY_WINDOW_CAP_MS, RETRY_WINDOW_MS * 2 ** this.retryAttempts);
    return RETRY_MIN_MS + Math.floor(this.random() * (windowMs - RETRY_MIN_MS));
  }

  private onTransport(e: WsEvent): void {
    if (this.phase !== 'transport') return;
    switch (e.type) {
      case 'connecting':
        this.emit('CONNECTING', e.url);
        break;
      case 'open':
        this.connected = true;
        this.connectedAt = performance.now();
        this.emit('OPEN', undefined);
        break;
      case 'message':
        this.dispatchRaw(e.data);
        break;
      case 'error':
        this.emit('SOCKETERROR', e.message);
        break;
      case 'close':
        this.onClose(e.code);
        break;
    }
  }

  private markClosed(): boolean {
    this.phase = 'closed';
    this.connected = false;
    // Measure elapsed time so clock corrections cannot affect reconnect backoff.
    const stable = this.connectedAt !== null && performance.now() - this.connectedAt >= STABLE_CONNECTION_MS;
    this.connectedAt = null;
    if (stable) this.retryAttempts = 0;
    return stable;
  }

  private onClose(code: number): void {
    const stable = this.markClosed();
    if (!this.retryOnDisconnect) {
      this.emit('CLOSE', 0);
      return;
    }
    this.clearRetry();
    // Offline: wait for setOnline(true) instead of retrying.
    if (!this.online) {
      this.emit('CLOSE', 0);
      return;
    }
    if (code === 1001 && stable) {
      this.retryTimer = setTimeout(() => void this.connect(), Math.floor(this.random() * GOING_AWAY_SPREAD_MS));
      this.emit('CLOSE', 0);
      return;
    }
    const delay = this.retryDelay();
    this.retryTimer = setTimeout(() => void this.connect(), delay);
    this.emit('CLOSE', delay);
  }
}
