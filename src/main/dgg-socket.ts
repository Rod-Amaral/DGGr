import WebSocket from 'ws';
import type { WsEvent } from '../shared/ipc';

const ORIGIN = 'https://www.destiny.gg';
const HEARTBEAT_MS = 30_000;

export function isAllowedSocketUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (
      url.protocol === 'wss:' &&
      (url.hostname === 'destiny.gg' || url.hostname.endsWith('.destiny.gg')) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

/**
 * The chat websocket. It lives in the main process so it can present the
 * destiny.gg session cookies and Origin exactly like the website does; the
 * renderer only sees text frames and lifecycle events.
 */
export class DggSocket {
  private socket: WebSocket | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private generation = 0;

  constructor(
    private readonly emit: (event: WsEvent) => void,
    private readonly cookieHeader: () => Promise<string>,
    private readonly userAgent: () => string,
    private readonly allowUrl: (url: string) => boolean = isAllowedSocketUrl,
    private readonly heartbeatMs: number = HEARTBEAT_MS,
  ) {}

  async connect(url: string): Promise<void> {
    this.drop();
    const generation = ++this.generation;
    if (!this.allowUrl(url)) {
      this.emit({ type: 'error', message: 'blocked websocket url' });
      this.emit({ type: 'close', code: 1008, reason: 'blocked' });
      return;
    }
    this.emit({ type: 'connecting', url });

    let cookie = '';
    try {
      cookie = await this.cookieHeader();
    } catch {
      cookie = '';
    }
    if (generation !== this.generation) return;

    const headers: Record<string, string> = { Origin: ORIGIN, 'User-Agent': this.userAgent() };
    if (cookie) headers.Cookie = cookie;

    let socket: WebSocket;
    try {
      socket = new WebSocket(url, { headers, handshakeTimeout: 15_000 });
    } catch (err) {
      this.emit({ type: 'error', message: String((err as Error)?.message ?? err) });
      this.emit({ type: 'close', code: 1006, reason: 'failed' });
      return;
    }
    this.socket = socket;

    const live = () => generation === this.generation;
    socket.on('open', () => {
      if (!live()) return;
      this.startHeartbeat(socket);
      this.emit({ type: 'open' });
    });
    socket.on('message', (data, isBinary) => {
      if (!live() || isBinary) return;
      this.emit({ type: 'message', data: data.toString() });
    });
    socket.on('error', (err) => live() && this.emit({ type: 'error', message: String(err?.message ?? err) }));
    socket.on('close', (code, reason) => {
      if (!live()) return;
      this.stopHeartbeat();
      this.socket = null;
      this.emit({ type: 'close', code, reason: reason.toString() });
    });
  }

  send(frame: string): boolean {
    if (this.socket && this.socket.readyState === WebSocket.OPEN && typeof frame === 'string') {
      this.socket.send(frame);
      return true;
    }
    return false;
  }

  /** Close on request. The caller owns its intentional disconnect state. */
  disconnect(): void {
    this.drop();
    this.generation += 1;
  }

  /** Close quietly: no further events from the old socket reach the renderer. */
  private drop(): void {
    this.stopHeartbeat();
    const old = this.socket;
    this.socket = null;
    if (old) {
      old.removeAllListeners();
      old.on('error', () => {});
      try {
        if (old.readyState === WebSocket.CONNECTING) old.terminate();
        else old.close(1000);
      } catch {
        /* ignore */
      }
    }
  }

  private startHeartbeat(socket: WebSocket): void {
    // Unlike the web client, desktop probes the transport too, as Android does.
    // A lost network path can leave TCP open without delivering a close event.
    let awaitingPong = false;
    socket.on('pong', () => {
      awaitingPong = false;
    });
    this.heartbeat = setInterval(() => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (awaitingPong) {
        socket.terminate();
        return;
      }
      awaitingPong = true;
      socket.ping();
    }, this.heartbeatMs).unref();
  }

  private stopHeartbeat(): void {
    if (this.heartbeat === null) return;
    clearInterval(this.heartbeat);
    this.heartbeat = null;
  }
}
