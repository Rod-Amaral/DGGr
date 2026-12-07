// Signing in to Kick and Google for the power-user chats, in the user's own
// browser (AGENTS.md rule 8: no embedded sign-in). OAuth 2 code flow with
// PKCE and the user's own app (client ID and secret):
// 1. DGGr listens on a loopback address for the redirect,
// 2. opens the provider's sign-in page in the system browser,
// 3. checks `state`, exchanges the code for tokens, and reads the account name.
// Tokens are stored encrypted by key-store.ts; refreshing happens here too.

import crypto from 'node:crypto';
import http from 'node:http';
import type { ExternalSourceId } from '../shared/external-chats';
import { KICK_REDIRECT_URI } from '../shared/external-chats';
import type { StoredTokens } from './key-store';
import type { KickRequest } from './kick-chat';
import type { ApiResponse } from './youtube-chat';

export const SIGN_IN_CANCELLED = 'Sign-in was cancelled.';

export interface OAuthProvider {
  source: ExternalSourceId;
  name: string;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  extraParams: Record<string, string>;
  /** Fixed port (Kick: it must match the app's redirect URL exactly) or 0 for any free one (Google allows any loopback port). */
  port: number;
  /** The redirect URI for a port. */
  redirectUri(port: number): string;
  /** The signed-in account's name from the API, given an access token. */
  accountRequest(token: string): KickRequest;
  accountName(body: unknown): string;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function first(value: unknown): Record<string, unknown> {
  return record(Array.isArray(value) ? value[0] : null);
}

export const KICK_OAUTH: OAuthProvider = {
  source: 'kick',
  name: 'Kick',
  authorizeUrl: 'https://id.kick.com/oauth/authorize',
  tokenUrl: 'https://id.kick.com/oauth/token',
  scopes: ['user:read', 'channel:read', 'chat:write', 'moderation:ban'],
  extraParams: {},
  port: Number(new URL(KICK_REDIRECT_URI).port),
  redirectUri: () => KICK_REDIRECT_URI,
  accountRequest: (token) => ({ method: 'GET', url: 'https://api.kick.com/public/v1/users', token }),
  accountName: (body) => {
    const name = first(record(body).data).name;
    return typeof name === 'string' ? name : '';
  },
};

export const GOOGLE_OAUTH: OAuthProvider = {
  source: 'youtube',
  name: 'Google',
  authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  // Sending to live chat needs youtube.force-ssl (or youtube); DGGr asks for no more.
  scopes: ['https://www.googleapis.com/auth/youtube.force-ssl'],
  // A refresh token every time, so signing in again replaces a lost one.
  extraParams: { access_type: 'offline', prompt: 'consent' },
  port: 0,
  redirectUri: (port) => `http://127.0.0.1:${port}/callback`,
  accountRequest: (token) => ({
    method: 'GET',
    url: 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
    token,
  }),
  accountName: (body) => {
    const title = record(first(record(body).items).snippet).title;
    return typeof title === 'string' ? title : '';
  },
};

const base64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A PKCE verifier and its S256 challenge (RFC 7636). */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = base64url(crypto.randomBytes(48));
  return { verifier, challenge: base64url(crypto.createHash('sha256').update(verifier).digest()) };
}

export function authorizeUrl(
  provider: OAuthProvider,
  clientId: string,
  redirectUri: string,
  state: string,
  challenge: string,
): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: provider.scopes.join(' '),
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...provider.extraParams,
  });
  return `${provider.authorizeUrl}?${params.toString()}`;
}

/** The redirect's outcome: the code, or why there is none. */
export function readRedirect(rawUrl: string, state: string): { code: string } | { error: string } | null {
  let url: URL;
  try {
    url = new URL(rawUrl, 'http://127.0.0.1');
  } catch {
    return null;
  }
  if (url.pathname !== '/callback') return null;
  if (url.searchParams.get('state') !== state) return { error: 'The sign-in answer didn’t match. Try again.' };
  const error = url.searchParams.get('error');
  if (error) return { error: error === 'access_denied' ? SIGN_IN_CANCELLED : `Sign-in failed (${error}).` };
  const code = url.searchParams.get('code');
  return code ? { code } : { error: 'The sign-in answer had no code. Try again.' };
}

const DONE_PAGE = `<!doctype html><meta charset="utf-8"><title>DGGr</title>
<body style="font:16px system-ui;background:#1a1a1a;color:#eee;display:grid;place-items:center;height:90vh">
<p>You can close this tab and go back to DGGr.</p></body>`;

/**
 * Listens on 127.0.0.1 (and ::1, as browsers may resolve "localhost" to
 * either) for the provider's redirect. Resolves once with its outcome.
 */
export async function listenForRedirect(
  port: number,
  state: string,
  timeoutMs = 5 * 60_000,
  signal?: AbortSignal,
): Promise<{ port: number; result: Promise<{ code: string } | { error: string }>; close(): void }> {
  const servers: http.Server[] = [];
  let finish: (r: { code: string } | { error: string }) => void = () => {};
  const result = new Promise<{ code: string } | { error: string }>((resolve) => (finish = resolve));
  const handler: http.RequestListener = (req, res) => {
    const outcome = req.method === 'GET' ? readRedirect(req.url ?? '', state) : null;
    if (!outcome) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(DONE_PAGE);
    finish(outcome);
  };
  const listen = (host: string, p: number) =>
    new Promise<http.Server | null>((resolve) => {
      const server = http.createServer(handler);
      server.once('error', () => resolve(null));
      server.listen(p, host, () => resolve(server));
    });
  const main = await listen('127.0.0.1', port);
  if (!main) throw new Error(`port ${port} is in use`);
  servers.push(main);
  const actual = (main.address() as { port: number }).port;
  const v6 = await listen('::1', actual);
  if (v6) servers.push(v6);
  const close = () => servers.forEach((s) => s.close());
  const timer = setTimeout(() => finish({ error: 'Sign-in timed out. Try again.' }), timeoutMs);
  // The user stopped waiting (Settings › Cancel sign-in): close the port at once.
  const cancel = () => {
    finish({ error: SIGN_IN_CANCELLED });
    close();
  };
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });
  void result.then(() => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    // Stop listening at once, so a new sign-in can use the port. close() only refuses new
    // connections: the "you can close this tab" page still reaches the browser.
    close();
  });
  return { port: actual, result, close };
}

export interface AuthDeps {
  request(req: KickRequest): Promise<ApiResponse>;
  openExternal(url: string): void;
  now(): number;
}

function tokensFrom(body: unknown, now: number, previousRefresh = ''): Omit<StoredTokens, 'account'> | null {
  const b = record(body);
  if (typeof b.access_token !== 'string' || !b.access_token) return null;
  const seconds = typeof b.expires_in === 'number' ? b.expires_in : 3600;
  return {
    access: b.access_token,
    // Google sends no new refresh token on refresh; keep the one we have.
    refresh: typeof b.refresh_token === 'string' && b.refresh_token ? b.refresh_token : previousRefresh,
    expires: now + seconds * 1000,
  };
}

/** RFC 6749 scope is optional on token replies. Omission keeps the requested grant. */
function kickScope(provider: OAuthProvider, body: unknown): 'granted' | 'reduced' | 'invalid' {
  const scope = record(body).scope;
  if (provider.source !== 'kick' || scope === undefined) return 'granted';
  if (scope === '') return 'reduced';
  // Kick documents a space-separated list of permission names (for example channel:read).
  if (typeof scope !== 'string' || !/^[a-zA-Z0-9_:.-]+(?: [a-zA-Z0-9_:.-]+)*$/.test(scope)) return 'invalid';
  const granted = new Set(scope.split(' '));
  return provider.scopes.every((required) => granted.has(required)) ? 'granted' : 'reduced';
}

function oauthError(body: unknown): string {
  const b = record(body);
  const text = b.error_description ?? b.error ?? b.message;
  return typeof text === 'string' ? text : '';
}

/** The whole browser sign-in. */
export async function signIn(
  provider: OAuthProvider,
  clientId: string,
  clientSecret: string,
  deps: AuthDeps,
  signal?: AbortSignal,
): Promise<{ ok: true; tokens: StoredTokens } | { ok: false; error: string }> {
  const state = base64url(crypto.randomBytes(24));
  const { verifier, challenge } = pkcePair();
  let loopback;
  try {
    loopback = await listenForRedirect(provider.port, state, undefined, signal);
  } catch {
    return {
      ok: false,
      error: `DGGr couldn’t listen on port ${provider.port} for the ${provider.name} sign-in. Close the program using it and try again.`,
    };
  }
  const redirectUri = provider.redirectUri(loopback.port);
  deps.openExternal(authorizeUrl(provider, clientId, redirectUri, state, challenge));
  const outcome = await loopback.result;
  if ('error' in outcome) return { ok: false, error: outcome.error };
  if (signal?.aborted) return { ok: false, error: SIGN_IN_CANCELLED };
  const exchanged = await deps.request({
    method: 'POST',
    url: provider.tokenUrl,
    form: {
      grant_type: 'authorization_code',
      code: outcome.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    },
  });
  const tokens = tokensFrom(exchanged.body, deps.now());
  if (exchanged.status !== 200 || !tokens) {
    const why = oauthError(exchanged.body);
    return {
      ok: false,
      error: `${provider.name} didn’t finish the sign-in${why ? ` (${why})` : ''}. Check your client ID and secret, and that the redirect URL matches.`,
    };
  }
  if (kickScope(provider, exchanged.body) !== 'granted') {
    return { ok: false, error: 'Kick did not grant the permissions DGGr requested. Sign in again to allow them.' };
  }
  const account = await deps.request(provider.accountRequest(tokens.access));
  return { ok: true, tokens: { ...tokens, account: account.status === 200 ? provider.accountName(account.body) : '' } };
}

/** Only Kick's user-token endpoint can confirm that a saved Kick grant no longer suffices. */
export const KICK_AUTHORIZATION_LOST = Symbol('Kick authorization lost');

/** A usable token, temporary unavailability, or a confirmed loss of this specific grant. */
export async function freshToken(
  provider: OAuthProvider,
  stored: StoredTokens,
  clientId: string,
  clientSecret: string,
  deps: AuthDeps,
  save: (tokens: StoredTokens) => Promise<boolean>,
): Promise<string | null | typeof KICK_AUTHORIZATION_LOST> {
  if (stored.expires > deps.now() + 60_000) return stored.access;
  if (!stored.refresh) return null;
  const response = await deps.request({
    method: 'POST',
    url: provider.tokenUrl,
    form: {
      grant_type: 'refresh_token',
      refresh_token: stored.refresh,
      client_id: clientId,
      client_secret: clientSecret,
    },
  });
  if (response.status !== 200) {
    if (
      provider.source === 'kick' &&
      (response.status === 400 || response.status === 401) &&
      record(response.body).error === 'invalid_grant'
    )
      return KICK_AUTHORIZATION_LOST;
    return null;
  }
  const tokens = tokensFrom(response.body, deps.now(), stored.refresh);
  if (!tokens) return null;
  const scope = kickScope(provider, response.body);
  if (scope === 'reduced') return KICK_AUTHORIZATION_LOST;
  if (scope === 'invalid') return null;
  const saved = await save({ ...tokens, account: stored.account });
  return saved ? tokens.access : null;
}
