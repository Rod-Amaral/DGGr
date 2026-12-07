import crypto from 'node:crypto';
import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  KickChatReader,
  kickEmotes,
  kickMessage,
  kickText,
  verifyKickSignature,
  type KickRequest,
} from '../src/main/kick-chat';
import { KickWebhookServer } from '../src/main/kick-webhook-server';
import type { ExternalChatMessage, ExternalStatus } from '../src/shared/external-chats';
import type { ApiResponse } from '../src/main/youtube-chat';

// A key pair standing in for Kick's: the reader gets the public half, the test signs with the private half.
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const NOW = Date.parse('2026-12-04T22:00:00Z');

function sign(id: string, timestamp: string, body: string, key = privateKey): string {
  return crypto.sign('sha256', Buffer.from(`${id}.${timestamp}.${body}`), key).toString('base64');
}

function chatPayload(id: string, content: string, broadcaster = 42) {
  return {
    message_id: id,
    broadcaster: { user_id: broadcaster, username: 'Destiny', channel_slug: 'destiny' },
    sender: { user_id: 7, username: 'KickFan', identity: { username_color: '#75FD46', badges: [] } },
    content,
    emotes: [],
    created_at: '2026-12-04T21:59:58Z',
  };
}

function delivery(payload: unknown, opts: { id?: string; ts?: string; type?: string; key?: crypto.KeyObject } = {}) {
  const body = JSON.stringify(payload);
  const id = opts.id ?? 'evt-1';
  const ts = opts.ts ?? '2026-12-04T21:59:59Z';
  return {
    headers: {
      'kick-event-message-id': id,
      'kick-event-message-timestamp': ts,
      'kick-event-signature': sign(id, ts, body, opts.key),
      'kick-event-type': opts.type ?? 'chat.message.sent',
      'kick-event-version': '1',
    },
    body,
  };
}

const ok = (body: unknown, status = 200): ApiResponse => ({ status, body });

/** The normal answers, in order: key, token, channel, existing subscriptions, new subscription. */
function happyPath(existing: unknown[] = []): ApiResponse[] {
  return [
    ok({ data: { public_key: PUBLIC_PEM } }),
    ok({ access_token: 'app-token', expires_in: 3600 }),
    ok({ data: [{ broadcaster_user_id: 42, slug: 'destiny' }] }),
    ok({ data: existing }),
    ok({ data: [{ name: 'chat.message.sent', version: 1, subscription_id: 'sub-1' }] }),
  ];
}

function deferredResponse() {
  let resolve!: (response: ApiResponse) => void;
  const promise = new Promise<ApiResponse>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function harness(
  responses: (ApiResponse | Promise<ApiResponse>)[],
  respond?: (request: KickRequest) => ApiResponse | Promise<ApiResponse> | undefined,
) {
  const requests: KickRequest[] = [];
  const messages: ExternalChatMessage[] = [];
  const statuses: ExternalStatus[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const reader = new KickChatReader({
    request: async (req) => {
      requests.push(req);
      return respond?.(req) ?? responses.shift() ?? { status: 0, body: null };
    },
    onMessages: (m) => messages.push(...m),
    onStatus: (s) => statuses.push(s),
    setTimer: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimer: () => {},
    now: () => NOW,
    listenAddress: 'http://127.0.0.1:47822',
  });
  const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  };
  return { reader, requests, messages, statuses, timers, settle };
}

const START = { channel: 'destiny', clientId: 'client-id-1', clientSecret: 'client-secret-1' };

describe('Kick chat reader', () => {
  it('gets a token, finds the channel and subscribes to its chat', async () => {
    const h = harness(happyPath());
    h.reader.start(START);
    await h.settle();
    expect(h.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      'GET https://api.kick.com/public/v1/public-key',
      'POST https://id.kick.com/oauth/token',
      'GET https://api.kick.com/public/v1/channels?slug=destiny',
      'GET https://api.kick.com/public/v1/events/subscriptions?broadcaster_user_id=42',
      'POST https://api.kick.com/public/v1/events/subscriptions',
    ]);
    expect(h.reader.destination).toEqual({ id: 42, channel: 'destiny' });
    expect(h.requests[1]?.form).toEqual({
      grant_type: 'client_credentials',
      client_id: 'client-id-1',
      client_secret: 'client-secret-1',
    });
    expect(h.requests.slice(2).every((r) => r.token === 'app-token')).toBe(true);
    expect(h.requests[4]?.json).toEqual({
      broadcaster_user_id: 42,
      events: [{ name: 'chat.message.sent', version: 1 }],
      method: 'webhook',
    });
    expect(h.statuses.at(-1)).toMatchObject({ state: 'waiting', detail: expect.stringContaining('127.0.0.1:47822') });
  });

  it('reuses a chat subscription the app already has', async () => {
    const h = harness(happyPath([{ event: 'chat.message.sent', broadcaster_user_id: 42, id: 'old' }]));
    h.reader.start(START);
    await h.settle();
    expect(h.requests.filter((r) => r.method === 'POST' && r.url.endsWith('/subscriptions'))).toEqual([]);
    h.reader.stop();
    await h.settle();
    expect(h.requests.some((r) => r.method === 'DELETE')).toBe(false); // not ours to remove
  });

  it('removes its subscription when creation finishes after the reader stopped', async () => {
    const creating = deferredResponse();
    const responses = happyPath();
    const created = responses.pop()!;
    const h = harness([...responses, creating.promise, ok({}, 204)]);
    h.reader.start(START);
    await h.settle();
    expect(h.requests.at(-1)).toMatchObject({
      method: 'POST',
      url: 'https://api.kick.com/public/v1/events/subscriptions',
    });

    h.reader.stop();
    creating.resolve(created);
    await h.settle();

    expect(h.requests.at(-1)).toMatchObject({
      method: 'DELETE',
      url: 'https://api.kick.com/public/v1/events/subscriptions?id=sub-1',
    });
    expect(h.reader.running).toBe(false);
  });

  it('waits for the old subscription to be deleted before looking up subscriptions on restart', async () => {
    const deleting = deferredResponse();
    const responses = happyPath();
    const h = harness([...responses, ...responses.slice(2)], (req) =>
      req.method === 'DELETE' ? deleting.promise : undefined,
    );
    const subscriptionRequests = () =>
      h.requests.filter((r) => r.url.includes('/events/subscriptions')).map((r) => r.method);
    h.reader.start(START);
    await h.settle();

    h.reader.start(START);
    await h.settle();
    expect(subscriptionRequests()).toEqual(['GET', 'POST', 'DELETE']);

    deleting.resolve(ok({}, 204));
    await h.settle();
    expect(subscriptionRequests()).toEqual(['GET', 'POST', 'DELETE', 'GET', 'POST']);
    expect(h.statuses.at(-1)?.detail).toContain('Subscribed to destiny');
  });

  it('shows signed chat lines for its channel, once it is subscribed', async () => {
    const h = harness(happyPath());
    h.reader.start(START);
    await h.settle();
    const d = delivery(chatPayload('m1', 'hi [emote:37226:KEKW] there'));
    expect(h.reader.handleWebhook(d.headers, d.body)).toBe(200);
    expect(h.messages).toEqual([
      {
        source: 'kick',
        channel: 'destiny',
        id: 'm1',
        user: { id: 7, name: 'KickFan', color: '#75fd46' },
        text: 'hi KEKW there',
        timestamp: Date.parse('2026-12-04T21:59:58Z'),
        emotes: [{ name: 'KEKW', id: '37226' }],
      },
    ]);
    expect(h.statuses.at(-1)).toMatchObject({ state: 'live' });
  });

  it('uses only the signed broadcaster channel for the report destination', () => {
    const payload = chatPayload('report-origin', 'https://kick.com/unrelated');
    const sender = { ...payload.sender, channel_slug: 'sender_page' };
    const from = (channel_slug: unknown) =>
      kickMessage({ ...payload, sender, broadcaster: { ...payload.broadcaster, channel_slug } }).message;
    expect(from('Some_Channel')?.channel).toBe('some_channel');
    for (const invalid of [
      undefined,
      '../sender_page',
      'viewer?report=1',
      'https://kick.com/sender_page',
      '//elsewhere.test',
    ]) {
      expect(from(invalid)).toBeTruthy();
      expect(from(invalid)?.channel).toBeUndefined();
    }
  });

  it('links a signed message to the selected broadcaster when its slug is absent or unusable', async () => {
    const h = harness(happyPath());
    h.reader.start(START);
    await h.settle();
    const payload = chatPayload('no-slug', 'hello');
    payload.broadcaster.channel_slug = '../another-site';
    const d = delivery(payload);
    expect(h.reader.handleWebhook(d.headers, d.body)).toBe(200);
    expect(h.messages[0]?.channel).toBe('destiny');
    h.reader.stop();
    expect(h.reader.destination).toBeNull();
  });

  it('refuses deliveries Kick didn’t sign', async () => {
    const h = harness(happyPath());
    h.reader.start(START);
    await h.settle();
    const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    const forged = delivery(chatPayload('m1', 'forged'), { key: other });
    expect(h.reader.handleWebhook(forged.headers, forged.body)).toBe(401);
    const tampered = delivery(chatPayload('m2', 'original'));
    expect(h.reader.handleWebhook(tampered.headers, tampered.body.replace('original', 'changed!'))).toBe(401);
    expect(h.reader.handleWebhook({}, '{}')).toBe(401);
    expect(h.messages).toEqual([]);
  });

  it('acknowledges but drops other channels, other events and old replays', async () => {
    const h = harness(happyPath());
    h.reader.start(START);
    await h.settle();
    const cases = [
      delivery(chatPayload('a', 'other channel', 99)),
      delivery({ follower: {} }, { type: 'channel.followed' }),
      delivery(chatPayload('b', 'replayed'), { ts: '2026-12-04T21:00:00Z' }),
    ];
    for (const d of cases) expect(h.reader.handleWebhook(d.headers, d.body)).toBe(200);
    expect(h.messages).toEqual([]);
  });

  it('stops and asks the user when Kick refuses the client ID or secret', async () => {
    const h = harness([
      ok({ data: { public_key: PUBLIC_PEM } }),
      ok({ error: 'invalid_client', error_description: 'Client authentication failed' }, 401),
    ]);
    h.reader.start(START);
    await h.settle();
    expect(h.statuses.at(-1)).toMatchObject({ state: 'error', detail: expect.stringContaining('client ID or secret') });
    expect(h.reader.running).toBe(false);
    expect(h.timers).toEqual([]);
  });

  it('says when the channel doesn’t exist', async () => {
    const answers = happyPath();
    answers[2] = ok({ data: [] });
    const h = harness(answers);
    h.reader.start(START);
    await h.settle();
    expect(h.statuses.at(-1)).toMatchObject({ state: 'error', detail: expect.stringContaining('wasn’t found') });
  });

  it('explains a refused subscription', async () => {
    const answers = happyPath();
    answers[4] = ok({ data: [{ name: 'chat.message.sent', error: 'webhooks not enabled' }] });
    const h = harness(answers);
    h.reader.start(START);
    await h.settle();
    expect(h.statuses.at(-1)).toMatchObject({
      state: 'error',
      detail: expect.stringContaining('webhooks not enabled'),
    });
  });

  it('retries with growing waits when Kick can’t be reached', async () => {
    const h = harness([
      { status: 0, body: null },
      { status: 0, body: null },
    ]);
    h.reader.start(START);
    await h.settle();
    expect(h.timers.at(-1)?.ms).toBe(5_000);
    h.timers.shift()?.fn();
    await h.settle();
    expect(h.timers.at(-1)?.ms).toBe(10_000);
  });

  it('hints at the tunnel when nothing arrives for a while', async () => {
    const h = harness(happyPath());
    h.reader.start(START);
    await h.settle();
    const hint = h.timers.find((t) => t.ms === 180_000);
    hint?.fn();
    expect(h.statuses.at(-1)?.detail).toContain('tunnel');
  });

  it('removes the subscription it created when stopped', async () => {
    const h = harness([...happyPath(), ok({}, 204)]);
    h.reader.start(START);
    await h.settle();
    h.reader.stop();
    await h.settle();
    expect(h.requests.at(-1)).toMatchObject({
      method: 'DELETE',
      url: 'https://api.kick.com/public/v1/events/subscriptions?id=sub-1',
      token: 'app-token',
    });
    const d = delivery(chatPayload('late', 'after stop'));
    h.reader.handleWebhook(d.headers, d.body);
    expect(h.messages).toEqual([]);
  });
});

describe('Kick payloads', () => {
  it('turn emote codes into their names', () => {
    expect(kickText('[emote:1:PogU] and [emote:22:Wave]')).toBe('PogU and Wave');
    expect(kickText('[emote:x:Bad] [emote:1:]')).toBe('[emote:x:Bad] [emote:1:]');
    // Back to back, each is still its own word, so each can show as an image.
    expect(kickText('[emote:1:PogU][emote:22:Wave]!')).toBe('PogU Wave !');
    expect(kickText('no  emotes  here')).toBe('no  emotes  here');
  });

  it('list the emotes with their ids, once per name', () => {
    expect(kickEmotes('[emote:1:PogU] hi [emote:22:Wave] [emote:3:PogU] [emote:x:Bad]')).toEqual([
      { name: 'PogU', id: '1' },
      { name: 'Wave', id: '22' },
    ]);
    expect(kickEmotes('plain text')).toEqual([]);
  });

  it('give the broadcaster and a checked line', () => {
    const { broadcasterId, message } = kickMessage(chatPayload('m', 'hello'));
    expect(broadcasterId).toBe(42);
    expect(message?.user).toEqual({ id: 7, name: 'KickFan', color: '#75fd46' });
    const payload = chatPayload('anon', 'hello');
    expect(
      kickMessage({ ...payload, sender: { ...payload.sender, is_anonymous: true } }).message?.user.id,
    ).toBeUndefined();
    expect(message?.channel).toBe('destiny');
    expect(kickMessage({}).message).toBeNull();
  });

  it('check signatures only with all the parts', () => {
    const s = sign('i', 't', 'b');
    expect(verifyKickSignature(PUBLIC_PEM, 'i', 't', 'b', s)).toBe(true);
    expect(verifyKickSignature('', 'i', 't', 'b', s)).toBe(false);
    expect(verifyKickSignature(PUBLIC_PEM, 'i', 't', 'b', 'not-base64!')).toBe(false);
    expect(verifyKickSignature('not a key', 'i', 't', 'b', s)).toBe(false);
  });
});

describe('Kick webhook listener', () => {
  const servers: KickWebhookServer[] = [];
  afterEach(() => servers.splice(0).forEach((s) => s.stop()));

  function post(port: number, method: string, body: string): Promise<number> {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method, path: '/', headers: { 'x-test': '1' } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end(body);
    });
  }

  it('passes POST bodies to the handler and answers with its status', async () => {
    const seen: string[] = [];
    const server = new KickWebhookServer('127.0.0.1', 0);
    servers.push(server);
    expect(
      await server.start((headers, body) => {
        seen.push(`${headers['x-test']}:${body}`);
        return 401;
      }),
    ).toBeNull();
    const port = server.boundPort;
    if (port === null) throw new Error('Expected the webhook listener to be bound');
    expect(await post(port, 'POST', 'hello')).toBe(401);
    expect(await post(port, 'GET', '')).toBe(405);
    expect(seen).toEqual(['1:hello']);
  });

  it('says when the port is taken', async () => {
    const first = new KickWebhookServer('127.0.0.1', 0);
    servers.push(first);
    await first.start(() => 200);
    const port = first.boundPort;
    if (port === null) throw new Error('Expected the first webhook listener to be bound');
    const second = new KickWebhookServer('127.0.0.1', port);
    servers.push(second);
    expect(await second.start(() => 200)).toContain('already in use');
    expect(second.listening).toBe(false);
    expect(second.boundPort).toBeNull();
  });
});
