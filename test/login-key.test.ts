import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { isPlausibleLoginKey, verifyLoginKey } from '../src/main/login-key';

describe('login key format', () => {
  it('accepts 10-64 letters and digits only', () => {
    expect(isPlausibleLoginKey('abcDEF1234')).toBe(true);
    expect(isPlausibleLoginKey('a'.repeat(64))).toBe(true);
    expect(isPlausibleLoginKey('short')).toBe(false);
    expect(isPlausibleLoginKey('a'.repeat(65))).toBe(false);
    expect(isPlausibleLoginKey('abc def 1234')).toBe(false);
    expect(isPlausibleLoginKey('abc;def=1234')).toBe(false);
  });
});

describe('login key check against a chat server', () => {
  let server: ReturnType<typeof createServer>;
  let wss: WebSocketServer;
  let url = '';
  const cookies: (string | undefined)[] = [];

  beforeAll(async () => {
    server = createServer();
    wss = new WebSocketServer({ server });
    wss.on('connection', (ws, req) => {
      cookies.push(req.headers.cookie);
      const key = /authtoken=(\w+)/.exec(req.headers.cookie ?? '')?.[1];
      if (key === 'goodkey12345') ws.send('ME {"id":7,"nick":"KeyUser","roles":[],"features":[]}');
      else if (key === 'bannedkey123') ws.send('ERR {"description":"banned"}');
      else ws.send('ME null');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    url = `ws://127.0.0.1:${(server.address() as { port: number }).port}/ws`;
  });
  afterAll(() => {
    wss.close();
    server.close();
  });

  const allow = () => true;

  it('accepts a key the server recognises, sending only the authtoken cookie', async () => {
    const r = await verifyLoginKey('goodkey12345', url, 'UA', 5000, allow);
    expect(r).toEqual({ ok: true, nick: 'KeyUser' });
    expect(cookies[cookies.length - 1]).toBe('authtoken=goodkey12345');
  });

  it('rejects a key the server ignores (ME null)', async () => {
    const r = await verifyLoginKey('wrongkey1234', url, 'UA', 5000, allow);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toMatch(/didn't accept this login key/);
  });

  it('reports bans', async () => {
    const r = await verifyLoginKey('bannedkey123', url, 'UA', 5000, allow);
    expect(r).toEqual({ ok: false, error: 'This account is banned from chat.' });
  });

  it('reports an unreachable server', async () => {
    const r = await verifyLoginKey('goodkey12345', 'ws://127.0.0.1:1/ws', 'UA', 5000, allow);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toMatch(/Could not connect/);
  });
});
