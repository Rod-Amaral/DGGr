import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import { parseClientConfig } from '../src/main/client-config';
import { DggSocket, isAllowedSocketUrl } from '../src/main/dgg-socket';
import { notificationRef, type WsEvent } from '../src/shared/ipc';
import { DggSource, type Transport } from '../src/renderer/core/source';

describe('client config scraping', () => {
  it('reads the live /embed/chat configuration', () => {
    const html = readFileSync(join(__dirname, 'fixtures', 'embed-chat.html'), 'utf8');
    const c = parseClientConfig(html);
    expect(c.wsUrl).toBe('wss://chat.destiny.gg/ws');
    expect(c.cdn).toBe('https://r2cdn.destiny.gg');
    expect(c.dggOrigin).toBe('https://www.destiny.gg');
    expect(c.cacheKey).toMatch(/^[\d.]+$/);
    expect(c.banAppealUrl).toBe('https://www.destiny.gg/profile/support/new?category=appeal');
    expect(c.profilePhotos.buddy).toMatch(/^https:\/\/cdn\.destiny\.gg\/img\/profile-photo-buddy/);
    expect(c.amazonTags?.['www.amazon.com']).toBe('destinygg-20');
  });
  it('rejects foreign hosts', () => {
    const html =
      '<script id="chat-include" data-ws-url="wss://evil.example/ws" data-cdn="https://evil.example"></script>';
    const c = parseClientConfig(html);
    expect(c.wsUrl).toBe('wss://chat.destiny.gg/ws');
    expect(c.cdn).toBe('https://cdn.destiny.gg');
  });
});

describe('websocket transport', () => {
  let server: ReturnType<typeof createServer>;
  let wss: WebSocketServer;
  let port = 0;
  const seen: { cookie?: string; origin?: string; ua?: string; frames: string[] } = { frames: [] };

  beforeAll(async () => {
    server = createServer();
    wss = new WebSocketServer({ server, autoPong: false });
    wss.on('connection', (ws, req) => {
      seen.cookie = req.headers.cookie;
      seen.origin = req.headers.origin;
      seen.ua = req.headers['user-agent'];
      ws.send('NAMES {"users":[],"connectioncount":1}');
      ws.on('message', (d) => {
        seen.frames.push(d.toString());
        if (d.toString() === 'QUIT now') ws.close(4000, 'bye');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    port = (server.address() as { port: number }).port;
  });
  afterAll(() => {
    wss.close();
    server.close();
  });

  it('only allows wss destiny.gg urls by default', () => {
    expect(isAllowedSocketUrl('wss://chat.destiny.gg/ws')).toBe(true);
    expect(isAllowedSocketUrl('ws://chat.destiny.gg/ws')).toBe(false);
    expect(isAllowedSocketUrl('wss://destiny.gg.evil.com/ws')).toBe(false);
  });

  it('sends the session cookies, Origin and user agent, and relays frames', async () => {
    const events: WsEvent[] = [];
    const sock = new DggSocket(
      (e) => events.push(e),
      async () => 'sid=abc; rememberme=def',
      () => 'TestAgent/1.0',
      () => true,
    );
    await sock.connect(`ws://127.0.0.1:${port}/ws`);
    await new Promise((r) => setTimeout(r, 300));
    expect(seen.cookie).toBe('sid=abc; rememberme=def');
    expect(seen.origin).toBe('https://www.destiny.gg');
    expect(seen.ua).toBe('TestAgent/1.0');
    expect(events.map((e) => e.type)).toEqual(['connecting', 'open', 'message']);
    expect(events[2]).toEqual({ type: 'message', data: 'NAMES {"users":[],"connectioncount":1}' });

    expect(sock.send('MSG {"data":"hi"}')).toBe(true);
    sock.send('QUIT now');
    await new Promise((r) => setTimeout(r, 300));
    expect(seen.frames).toContain('MSG {"data":"hi"}');
    expect(events[events.length - 1]).toEqual({ type: 'close', code: 4000, reason: 'bye' });
  });

  it('blocks foreign urls without connecting', async () => {
    const events: WsEvent[] = [];
    const sock = new DggSocket(
      (e) => events.push(e),
      async () => '',
      () => 'x',
    );
    await sock.connect('wss://evil.example/ws');
    expect(events.map((e) => e.type)).toEqual(['error', 'close']);
  });

  it('drops stale events after reconnecting', async () => {
    const events: WsEvent[] = [];
    const sock = new DggSocket(
      (e) => events.push(e),
      async () => '',
      () => 'x',
      () => true,
    );
    void sock.connect(`ws://127.0.0.1:${port}/ws`);
    await sock.connect(`ws://127.0.0.1:${port}/ws`);
    await new Promise((r) => setTimeout(r, 300));
    expect(events.filter((e) => e.type === 'open').length).toBe(1);
    const beforeDisconnect = [...events];
    sock.disconnect();
    expect(sock.send('unsent')).toBe(false);
    expect(events).toEqual(beforeDisconnect);
  });

  it('closes a socket that stops answering after staying healthy across several heartbeats', async () => {
    const events: WsEvent[] = [];
    const sock = new DggSocket(
      (e) => events.push(e),
      async () => '',
      () => 'x',
      () => true,
      50,
    );
    let pings = 0;
    let respond = true;
    wss.once('connection', (peer) => {
      peer.on('ping', (data) => {
        pings += 1;
        if (respond) peer.pong(data);
      });
    });

    try {
      await sock.connect(`ws://127.0.0.1:${port}/ws`);
      await vi.waitFor(() => expect(pings).toBeGreaterThanOrEqual(3), { interval: 10 });
      expect(events.map((e) => e.type)).toEqual(['connecting', 'open', 'message']);

      respond = false;
      await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'close', code: 1006, reason: '' }), {
        interval: 10,
      });
      expect(events.filter((e) => e.type === 'close')).toHaveLength(1);
      expect(sock.send('unsent')).toBe(false);
    } finally {
      sock.disconnect();
    }
  });
});

describe('connection backoff (renderer source)', () => {
  function fakeTransport() {
    let listener: (e: WsEvent) => void = () => {};
    const connects: string[] = [];
    const t: Transport = {
      connect: (url) => connects.push(url),
      disconnect: () => {},
      send: () => {},
      onEvent: (l) => {
        listener = l;
        return () => {};
      },
    };
    return { t, connects, fire: (e: WsEvent) => listener(e) };
  }

  it('dispatches server events and replays HISTORY lines', async () => {
    const f = fakeTransport();
    const s = new DggSource(f.t, () => 0.5);
    const got: string[] = [];
    s.handle('MSG', (d) => got.push((d as { data: string }).data));
    await s.connect('wss://chat.destiny.gg/ws');
    f.fire({ type: 'open' });
    f.fire({ type: 'message', data: 'MSG {"nick":"a","data":"one"}' });
    s.dispatchRaw('MSG {"nick":"b","data":"two"}');
    expect(got).toEqual(['one', 'two']);
    s.disconnect();
  });

  it('backs off with jitter and does not retry after disconnect()', async () => {
    const f = fakeTransport();
    const s = new DggSource(f.t, () => 0.5);
    const closes: number[] = [];
    s.on('CLOSE', (ms) => closes.push(ms));
    await s.connect('wss://chat.destiny.gg/ws');
    f.fire({ type: 'close', code: 1006, reason: '' });
    // attempt 1: window = min(60000, 3000 * 2^1) = 6000 -> 500 + floor(0.5 * 5500)
    expect(closes[0]).toBe(500 + Math.floor(0.5 * 5500));
    s.disconnect();
    expect(closes[1]).toBe(0);
    const before = f.connects.length;
    await new Promise((r) => setTimeout(r, 50));
    expect(f.connects.length).toBe(before);
  });

  it('reports notconnected instead of sending while offline', () => {
    const f = fakeTransport();
    const s = new DggSource(f.t);
    const errs: unknown[] = [];
    s.handle('ERR', (d) => errs.push(d));
    expect(s.send('MSG', { data: 'x' })).toBe(false);
    expect(errs).toEqual([{ description: 'notconnected' }]);
  });

  it('closes immediately even when the Android transport sends no close event', async () => {
    const f = fakeTransport();
    const s = new DggSource(f.t);
    const closes: number[] = [];
    s.on('CLOSE', (ms) => closes.push(ms));
    await s.connect('wss://chat.destiny.gg/ws');
    f.fire({ type: 'open' });
    expect(s.isConnected()).toBe(true);

    s.disconnect();
    f.fire({ type: 'open' }); // A notification from the discarded socket was already queued.
    s.disconnect();
    expect(s.isConnected()).toBe(false);
    expect(s.send('MSG', { data: 'unsent' })).toBe(false);
    expect(closes).toEqual([0]);
  });

  it('cancels a connection while the configuration request is still pending', async () => {
    const f = fakeTransport();
    const s = new DggSource(f.t);
    let finish!: (url: string) => void;
    s.beforeConnect = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const connect = s.connect('wss://chat.destiny.gg/ws');
    s.disconnect();
    finish('wss://chat.destiny.gg/stale');
    await connect;
    expect(f.connects).toEqual([]);
    expect(s.isConnected()).toBe(false);
  });

  it('ignores a superseded configuration result', async () => {
    const f = fakeTransport();
    const s = new DggSource(f.t);
    const closes: number[] = [];
    s.on('CLOSE', (ms) => closes.push(ms));
    let finish!: (url: string) => void;
    s.beforeConnect = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const older = s.connect('wss://chat.destiny.gg/old');
    s.disconnect();
    s.beforeConnect = async () => 'wss://chat.destiny.gg/new';
    await s.connect();
    finish('wss://chat.destiny.gg/stale');
    await older;
    f.fire({ type: 'open' });
    expect(f.connects).toEqual(['wss://chat.destiny.gg/new']);
    expect(s.isConnected()).toBe(true);
    expect(closes).toEqual([0]);
    s.disconnect();
  });

  it('handles a normal close from the server', async () => {
    const f = fakeTransport();
    const s = new DggSource(f.t, () => 0.5);
    const closes: number[] = [];
    s.on('CLOSE', (ms) => closes.push(ms));
    await s.connect('wss://chat.destiny.gg/ws');
    f.fire({ type: 'open' });
    f.fire({ type: 'close', code: 1000, reason: 'client' });
    expect(s.isConnected()).toBe(false);
    expect(closes).toEqual([3250]);
    s.disconnect();
  });

  it('caps backoff through repeated server rejections and resets it after a healthy session', async () => {
    vi.useFakeTimers();
    const f = fakeTransport();
    const s = new DggSource(f.t, () => 0.5);
    const closes: number[] = [];
    s.on('CLOSE', (ms) => closes.push(ms));
    try {
      await s.connect('wss://chat.destiny.gg/ws');
      for (const [i, delay] of [3250, 6250, 12250, 24250, 30250, 30250].entries()) {
        f.fire({ type: 'open' });
        f.fire({ type: 'close', code: 1001, reason: 'try later' });
        expect(closes.at(-1)).toBe(delay);
        await vi.advanceTimersByTimeAsync(delay - 1);
        expect(f.connects).toHaveLength(i + 1);
        await vi.advanceTimersByTimeAsync(1);
        expect(f.connects).toHaveLength(i + 2);
      }
      f.fire({ type: 'open' });
      await vi.advanceTimersByTimeAsync(5000);
      f.fire({ type: 'close', code: 1006, reason: '' });
      expect(closes.at(-1)).toBe(1750);
    } finally {
      s.disconnect();
      vi.useRealTimers();
    }
  });

  it('does not retry while offline and connects once when the network is back', async () => {
    vi.useFakeTimers();
    const f = fakeTransport();
    const s = new DggSource(f.t, () => 0.5);
    const closes: number[] = [];
    s.on('CLOSE', (ms) => closes.push(ms));
    try {
      await s.connect('wss://chat.destiny.gg/ws');
      f.fire({ type: 'open' });
      s.setOnline(false);
      expect(s.isConnected()).toBe(true); // the socket decides for itself whether it survived
      f.fire({ type: 'close', code: 1006, reason: '' });
      expect(closes).toEqual([0]);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(f.connects).toHaveLength(1);
      expect(s.attempts).toBe(1);

      s.setOnline(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(f.connects).toHaveLength(2);
      expect(s.isConnecting()).toBe(true);
      s.setOnline(true); // repeated reports change nothing
      await vi.advanceTimersByTimeAsync(0);
      expect(f.connects).toHaveLength(2);
    } finally {
      s.disconnect();
      vi.useRealTimers();
    }
  });

  it('cancels a pending retry when the network goes away', async () => {
    vi.useFakeTimers();
    const f = fakeTransport();
    const s = new DggSource(f.t, () => 0.5);
    const closes: number[] = [];
    s.on('CLOSE', (ms) => closes.push(ms));
    try {
      await s.connect('wss://chat.destiny.gg/ws');
      f.fire({ type: 'close', code: 1006, reason: '' });
      expect(closes).toEqual([3250]);
      s.setOnline(false);
      expect(closes).toEqual([3250, 0]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(f.connects).toHaveLength(1);
    } finally {
      s.disconnect();
      vi.useRealTimers();
    }
  });

  it('stays closed when the network returns after disconnect() or a ban', async () => {
    const f = fakeTransport();
    const s = new DggSource(f.t);
    s.setOnline(false);
    s.setOnline(true);
    expect(f.connects).toHaveLength(0); // never asked to connect

    await s.connect('wss://chat.destiny.gg/ws');
    s.disconnect();
    s.setOnline(false);
    s.setOnline(true);
    await Promise.resolve();
    expect(f.connects).toHaveLength(1);

    await s.connect();
    s.retryOnDisconnect = false; // what the chat does on `banned` / `toomanyconnections`
    s.setOnline(false);
    f.fire({ type: 'close', code: 1006, reason: '' });
    s.setOnline(true);
    await Promise.resolve();
    expect(f.connects).toHaveLength(2);
  });

  it.each([
    { name: 'jumps ahead during an unsteady connection', elapsed: 300, clockJump: 3_600_000, delay: 3250 },
    { name: 'jumps back during a healthy connection', elapsed: 5000, clockJump: -3_600_000, delay: 0 },
  ])('preserves backoff when the system clock $name', async ({ elapsed, clockJump, delay }) => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
    const startedAt = 7_200_000;
    const wallClock = vi.spyOn(Date, 'now').mockReturnValue(startedAt);
    const f = fakeTransport();
    const s = new DggSource(f.t, () => 0.5);
    const closes: number[] = [];
    s.on('CLOSE', (ms) => closes.push(ms));
    try {
      await s.connect('wss://chat.destiny.gg/ws');
      f.fire({ type: 'open' });
      await vi.advanceTimersByTimeAsync(elapsed);
      wallClock.mockReturnValue(startedAt + elapsed + clockJump);
      f.fire({ type: 'close', code: 1001, reason: 'going away' });
      expect(closes).toEqual([delay]);
    } finally {
      s.disconnect();
      wallClock.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe('notification line references', () => {
  it('only passes md5 hashes through', () => {
    expect(notificationRef('0123456789abcdef0123456789abcdef')).toBe('0123456789abcdef0123456789abcdef');
    expect(notificationRef('0123456789ABCDEF0123456789ABCDEF')).toBeUndefined();
    expect(notificationRef('../../etc')).toBeUndefined();
    expect(notificationRef(42)).toBeUndefined();
    expect(notificationRef(undefined)).toBeUndefined();
  });
});
