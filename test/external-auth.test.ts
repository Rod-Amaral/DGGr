import crypto from 'node:crypto';
import http from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  authorizeUrl,
  freshToken,
  GOOGLE_OAUTH,
  KICK_OAUTH,
  KICK_AUTHORIZATION_LOST,
  listenForRedirect,
  pkcePair,
  readRedirect,
  signIn,
  SIGN_IN_CANCELLED,
  type AuthDeps,
  type OAuthProvider,
} from '../src/main/external-auth';
import { checkText, sendToKick, sendToYouTube } from '../src/main/external-send';
import type { KickRequest } from '../src/main/kick-chat';
import type { ApiResponse } from '../src/main/youtube-chat';

/** Plays the browser: requests the redirect URL the sign-in page would send it to. */
function visit(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      })
      .on('error', reject);
  });
}

describe('browser sign-in', () => {
  it('makes a PKCE pair whose challenge is the verifier’s SHA-256', () => {
    const { verifier, challenge } = pkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    const expected = crypto.createHash('sha256').update(verifier).digest('base64url');
    expect(challenge).toBe(expected);
  });

  it('asks Kick for exactly the scopes DGGr uses', () => {
    const url = new URL(authorizeUrl(KICK_OAUTH, 'cid', 'http://localhost:47821/callback', 'st', 'ch'));
    expect(url.origin + url.pathname).toBe('https://id.kick.com/oauth/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'cid',
      redirect_uri: 'http://localhost:47821/callback',
      scope: 'user:read channel:read chat:write moderation:ban',
      state: 'st',
      code_challenge: 'ch',
      code_challenge_method: 'S256',
    });
    const google = new URL(authorizeUrl(GOOGLE_OAUTH, 'cid', 'http://127.0.0.1:5555/callback', 'st', 'ch'));
    expect(google.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/youtube.force-ssl');
    expect(google.searchParams.get('access_type')).toBe('offline');
  });

  it('reads the redirect only with the matching state', () => {
    expect(readRedirect('/callback?code=abc&state=s1', 's1')).toEqual({ code: 'abc' });
    expect(readRedirect('/callback?code=abc&state=other', 's1')).toMatchObject({ error: expect.any(String) });
    expect(readRedirect('/callback?error=access_denied&state=s1', 's1')).toEqual({ error: 'Sign-in was cancelled.' });
    expect(readRedirect('/favicon.ico', 's1')).toBeNull();
  });

  it('listens on loopback and answers the browser once the redirect arrives', async () => {
    const loop = await listenForRedirect(0, 'st8');
    expect(await visit(`http://127.0.0.1:${loop.port}/favicon.ico`)).toBe(404);
    expect(await visit(`http://127.0.0.1:${loop.port}/callback?state=st8&code=the-code`)).toBe(200);
    expect(await loop.result).toEqual({ code: 'the-code' });
    loop.close();
  });

  it('signs in: browser, code exchange with the verifier, then the account name', async () => {
    const requests: KickRequest[] = [];
    // A Kick-like provider on a free port, so the test doesn't need 47821.
    const provider: OAuthProvider = { ...KICK_OAUTH, port: 0, redirectUri: (p) => `http://127.0.0.1:${p}/callback` };
    const deps: AuthDeps = {
      now: () => 1_000,
      openExternal: (url) => {
        const u = new URL(url);
        void visit(`${u.searchParams.get('redirect_uri')}?code=c0de&state=${u.searchParams.get('state')}`);
      },
      request: async (req) => {
        requests.push(req);
        if (req.url.endsWith('/oauth/token')) {
          return { status: 200, body: { access_token: 'acc', refresh_token: 'ref', expires_in: 3600 } };
        }
        return { status: 200, body: { data: [{ name: 'StreamerName' }] } };
      },
    };
    const result = await signIn(provider, 'cid', 'secret', deps);
    expect(result).toEqual({
      ok: true,
      tokens: { access: 'acc', refresh: 'ref', expires: 1_000 + 3_600_000, account: 'StreamerName' },
    });
    expect(requests[0]?.form).toMatchObject({
      grant_type: 'authorization_code',
      code: 'c0de',
      client_id: 'cid',
      client_secret: 'secret',
    });
    expect(requests[0]?.form?.code_verifier).toMatch(/^[A-Za-z0-9_-]{43,}$/);
    expect(requests[1]).toMatchObject({ method: 'GET', url: 'https://api.kick.com/public/v1/users', token: 'acc' });
  });

  it('rejects a partial Kick grant at sign-in before requesting the account name', async () => {
    const provider = { ...KICK_OAUTH, port: 0, redirectUri: (port: number) => `http://127.0.0.1:${port}/callback` };
    const requests: string[] = [];
    const result = await signIn(provider, 'cid', 'secret', {
      now: () => 0,
      openExternal: (url) => {
        const params = new URL(url).searchParams;
        void visit(`${params.get('redirect_uri')}?state=${params.get('state')}&code=fixture`);
      },
      request: async (req) => {
        requests.push(req.url);
        return { status: 200, body: { access_token: 'fixture', scope: 'user:read' } };
      },
    });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('permissions') });
    expect(requests).toEqual(['https://id.kick.com/oauth/token']);
  });

  it('stops waiting and frees the port when the sign-in is cancelled', async () => {
    const abort = new AbortController();
    let redirect = '';
    const provider: OAuthProvider = { ...KICK_OAUTH, port: 0, redirectUri: (p) => `http://127.0.0.1:${p}/callback` };
    const deps: AuthDeps = {
      now: () => 0,
      openExternal: (url) => {
        redirect = new URL(url).searchParams.get('redirect_uri') ?? '';
        setTimeout(() => abort.abort(), 20);
      },
      request: async () => {
        throw new Error('no request may be made after cancelling');
      },
    };
    const result = await signIn(provider, 'cid', 'secret', deps, abort.signal);
    expect(result).toEqual({ ok: false, error: SIGN_IN_CANCELLED });
    await expect(visit(redirect)).rejects.toThrow(); // nothing listens any more
  });

  it('reports a refused code exchange', async () => {
    const provider: OAuthProvider = { ...GOOGLE_OAUTH };
    const deps: AuthDeps = {
      now: () => 0,
      openExternal: (url) => {
        const u = new URL(url);
        void visit(`${u.searchParams.get('redirect_uri')}?code=x&state=${u.searchParams.get('state')}`);
      },
      request: async () => ({ status: 400, body: { error: 'invalid_client' } }),
    };
    const result = await signIn(provider, 'cid', 'bad', deps);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('invalid_client') });
  });

  it('distinguishes confirmed Kick user-grant loss from temporary or ambiguous refresh failures', async () => {
    const stored = { access: 'old', refresh: 'refresh', expires: 0, account: 'fixture' };
    const fullScope = [...KICK_OAUTH.scopes].reverse().join(' ') + ' extra:scope';
    const cases: Array<[number, unknown, string | symbol | null]> = [
      [400, { error: 'invalid_grant' }, KICK_AUTHORIZATION_LOST],
      [401, { error: 'invalid_grant' }, KICK_AUTHORIZATION_LOST],
      [401, {}, null],
      [401, { error: 'invalid_client' }, null],
      [403, { error: 'invalid_grant' }, null],
      [429, { error: 'invalid_grant' }, null],
      [503, { error: 'invalid_grant' }, null],
      [0, {}, null],
      [200, { access_token: 'new', scope: 'user:read channel:read' }, KICK_AUTHORIZATION_LOST],
      [200, { access_token: 'new', scope: '' }, KICK_AUTHORIZATION_LOST],
      [200, { scope: 'user:read' }, null],
      [200, { access_token: 'new', scope: ['user:read'] }, null],
      [200, { access_token: 'new', scope: null }, null],
      [200, { access_token: 'new', scope: fullScope }, 'new'],
      [200, { access_token: 'new' }, 'new'],
    ];
    for (const [status, body, expected] of cases) {
      let saves = 0;
      const deps = { now: () => 0, openExternal: () => {}, request: async () => ({ status, body }) };
      expect(
        await freshToken(KICK_OAUTH, stored, 'id', 'secret', deps, async () => {
          saves++;
          return true;
        }),
      ).toBe(expected);
      expect(saves).toBe(expected === 'new' ? 1 : 0);
    }
    const deps = {
      now: () => 0,
      openExternal: () => {},
      request: async () => ({ status: 400, body: { error: 'invalid_grant' } }),
    };
    expect(await freshToken(GOOGLE_OAUTH, stored, 'id', 'secret', deps, async () => true)).toBeNull();
  });

  it('uses a token until a minute before it expires, then refreshes and keeps the refresh token', async () => {
    const stored = { access: 'old', refresh: 'keep-me', expires: 200_000, account: 'me' };
    const saved: unknown[] = [];
    const deps: AuthDeps = {
      now: () => 100_000,
      openExternal: () => {},
      request: async () => ({ status: 200, body: { access_token: 'new', expires_in: 3600 } }),
    };
    const save = async (value: unknown) => {
      saved.push(value);
      return true;
    };
    expect(await freshToken(GOOGLE_OAUTH, stored, 'c', 's', deps, save)).toBe('old');
    const later = { ...deps, now: () => 150_000 };
    expect(await freshToken(GOOGLE_OAUTH, stored, 'c', 's', later, save)).toBe('new');
    expect(saved).toEqual([{ access: 'new', refresh: 'keep-me', expires: 150_000 + 3_600_000, account: 'me' }]);
    const refused = { ...later, request: async (): Promise<ApiResponse> => ({ status: 400, body: {} }) };
    expect(await freshToken(GOOGLE_OAUTH, stored, 'c', 's', refused, save)).toBeNull();
    expect(await freshToken(GOOGLE_OAUTH, stored, 'c', 's', later, async () => false)).toBeNull();
  });
});

describe('sending', () => {
  it('checks the length each service takes and joins lines', () => {
    expect(checkText('kick', ' hi\nthere ')).toEqual({ text: 'hi there' });
    expect(checkText('youtube', 'x'.repeat(200))).toEqual({ text: 'x'.repeat(200) });
    expect(checkText('youtube', 'x'.repeat(201))).toMatchObject({ error: expect.stringContaining('201 characters') });
    expect(checkText('kick', 'x'.repeat(501))).toMatchObject({ error: expect.stringContaining('500') });
    expect(checkText('kick', '   ')).toMatchObject({ error: expect.any(String) });
  });

  it('sends to Kick as the user and returns the line to show', async () => {
    const requests: KickRequest[] = [];
    const result = await sendToKick(
      async (req) => {
        requests.push(req);
        return { status: 200, body: { data: { is_sent: true, message_id: 'k-1' } } };
      },
      'user-token',
      { id: 42, channel: 'fixture' },
      'hello',
      'Me',
      5_000,
    );
    expect(requests).toEqual([
      {
        method: 'POST',
        url: 'https://api.kick.com/public/v1/chat',
        token: 'user-token',
        json: { content: 'hello', type: 'user', broadcaster_user_id: 42 },
      },
    ]);
    expect(result).toEqual({
      ok: true,
      message: {
        source: 'kick',
        channel: 'fixture',
        id: 'k-1',
        user: { name: 'Me', color: null },
        text: 'hello',
        timestamp: 5_000,
      },
    });
  });

  it('explains Kick refusals', async () => {
    const send = (status: number, body: unknown = {}) =>
      sendToKick(async () => ({ status, body }), 't', { id: 1, channel: 'fixture' }, 'x', 'Me', 0);
    expect(await send(401)).toMatchObject({ ok: false, error: expect.stringContaining('Sign in to Kick again') });
    expect(await send(429)).toMatchObject({ ok: false, error: expect.stringContaining('too fast') });
    expect(await send(403, { message: 'Followers only' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('Followers only'),
    });
  });

  it('sends to YouTube live chat and uses the name YouTube gives back', async () => {
    const requests: KickRequest[] = [];
    const result = await sendToYouTube(
      async (req) => {
        requests.push(req);
        return { status: 200, body: { id: 'yt-1', authorDetails: { displayName: 'My Channel' } } };
      },
      'g-token',
      'chat-9',
      'hey',
      '',
      7_000,
    );
    expect(requests[0]).toMatchObject({
      method: 'POST',
      url: 'https://www.googleapis.com/youtube/v3/liveChat/messages?part=snippet,authorDetails',
      token: 'g-token',
      json: { snippet: { liveChatId: 'chat-9', type: 'textMessageEvent', textMessageDetails: { messageText: 'hey' } } },
    });
    expect(result).toMatchObject({
      ok: true,
      message: { source: 'youtube', id: 'yt-1', user: { name: 'My Channel' } },
    });
  });

  it('explains YouTube refusals', async () => {
    const send = (status: number, reason: string) =>
      sendToYouTube(async () => ({ status, body: { error: { errors: [{ reason }] } } }), 't', 'c', 'x', 'Me', 0);
    expect(await send(403, 'quotaExceeded')).toMatchObject({ error: expect.stringContaining('quota') });
    expect(await send(403, 'liveChatEnded')).toMatchObject({ error: expect.stringContaining('ended') });
    expect(await send(401, '')).toMatchObject({ error: expect.stringContaining('Sign in to YouTube again') });
    const forbidden = await sendToYouTube(
      async () => ({
        status: 403,
        body: { error: { message: 'The caller does not have permission', errors: [{ reason: 'forbidden' }] } },
      }),
      't',
      'c',
      'x',
      'Me',
      0,
    );
    expect(forbidden).toMatchObject({
      ok: false,
      error: expect.stringContaining('The caller does not have permission'),
    });
    expect(forbidden).toMatchObject({ error: expect.stringContaining('Signed in as') });
  });
});
