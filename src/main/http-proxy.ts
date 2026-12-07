import { net, type Session } from 'electron';
import type { HttpRequest, HttpResponse } from '../shared/ipc';
import { RELEASE_CDN_HOSTS, RELEASE_DOWNLOAD_HOST } from '../shared/release-hosts';

/**
 * The renderer HTTP proxy, the native package installer and the main process's
 * own requests ('main': never reachable from the renderer) have different host permissions.
 */
const ALLOWED_HOSTS = new Map<string, 'http' | 'installer' | 'main'>([
  ['www.destiny.gg', 'http'],
  ['destiny.gg', 'http'],
  ['cdn.destiny.gg', 'http'],
  ['r2cdn.destiny.gg', 'http'],
  ['api-v2.rustlesearch.dev', 'http'],
  ['youtube.com', 'http'],
  ['www.youtube.com', 'http'],
  ['api.fxtwitter.com', 'http'],
  // Public DGGr release and legal document checks use GitHub’s repository API without credentials.
  ['api.github.com', 'http'],
  // Only the native release installer retrieves binaries from GitHub and its asset CDN.
  [RELEASE_DOWNLOAD_HOST, 'installer'],
  // Power-user YouTube chat (main/youtube-chat.ts): the YouTube Data API with the user's own key.
  // Main process only, so the key never passes through the renderer.
  ['www.googleapis.com', 'main'],
  // Google sign-in for sending to YouTube chat: token exchange and refresh (main/external-auth.ts).
  // The sign-in page itself (accounts.google.com) opens in the user's own browser.
  ['oauth2.googleapis.com', 'main'],
  // Power-user Kick chat (main/kick-chat.ts): Kick's public API with the user's own Kick app.
  // OAuth tokens from id.kick.com; channels and event subscriptions on api.kick.com. Main process only.
  ['id.kick.com', 'main'],
  ['api.kick.com', 'main'],
  ...Array.from(RELEASE_CDN_HOSTS, (host) => [host, 'installer'] as const),
]);

const MAX_BODY_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const FORBIDDEN_HEADERS = new Set(['cookie', 'host', 'content-length', 'origin', 'referer', 'connection']);

export const DGG_ORIGIN = 'https://www.destiny.gg';

export function isDggHost(hostname: string): boolean {
  return hostname === 'destiny.gg' || hostname.endsWith('.destiny.gg');
}

export function isAllowedUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  if (ALLOWED_HOSTS.get(url.hostname) !== 'http') return null;
  return url;
}

/** A URL the main process may request itself (ALLOWED_HOSTS entries marked 'main'). */
export function isMainProcessUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  return ALLOWED_HOSTS.get(url.hostname) === 'main' ? url : null;
}

export function proxyRequest(ses: Session, req: HttpRequest): Promise<HttpResponse> {
  const url = isAllowedUrl(String(req?.url ?? ''));
  if (!url) {
    return Promise.resolve({ ok: false, status: 0, body: 'blocked', contentType: '' });
  }
  const method = req.method ?? 'GET';
  if (!['GET', 'POST', 'DELETE', 'PUT'].includes(method)) {
    return Promise.resolve({ ok: false, status: 0, body: 'bad method', contentType: '' });
  }
  const dgg = isDggHost(url.hostname);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: HttpResponse) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(res);
      }
    };

    const request = net.request({
      url: url.toString(),
      method,
      session: ses,
      useSessionCookies: dgg && req.credentials === true,
      redirect: 'follow',
      cache: 'no-store',
    });

    for (const [key, value] of Object.entries(req.headers ?? {})) {
      if (typeof value !== 'string' || FORBIDDEN_HEADERS.has(key.toLowerCase())) continue;
      request.setHeader(key, value);
    }
    if (!req.headers || !Object.keys(req.headers).some((k) => k.toLowerCase() === 'accept')) {
      request.setHeader('Accept', 'application/json, text/plain, */*');
    }
    if (dgg && method !== 'GET') {
      // The website checks where state-changing requests come from.
      request.setHeader('Origin', DGG_ORIGIN);
      request.setHeader('Referer', `${DGG_ORIGIN}/embed/chat`);
    }

    const timer = setTimeout(() => {
      request.abort();
      finish({ ok: false, status: 0, body: 'timeout', contentType: '' });
    }, TIMEOUT_MS);

    request.on('response', (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          request.abort();
          finish({ ok: false, status: 0, body: 'response too large', contentType: '' });
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        const header = response.headers['content-type'];
        const contentType = Array.isArray(header) ? (header[0] ?? '') : (header ?? '');
        const githubHeader = (key: string) => {
          const value = response.headers[key];
          return Array.isArray(value) ? value[0] : value;
        };
        finish({
          ...(url.hostname === 'api.github.com' && {
            githubRateLimit: {
              retryAfter: githubHeader('retry-after'),
              remaining: githubHeader('x-ratelimit-remaining'),
              reset: githubHeader('x-ratelimit-reset'),
            },
          }),
          ok: response.statusCode >= 200 && response.statusCode < 300,
          status: response.statusCode,
          body: Buffer.concat(chunks).toString('utf8'),
          contentType,
        });
      });
      response.on('error', () => finish({ ok: false, status: 0, body: 'response error', contentType: '' }));
    });
    request.on('error', (err) => finish({ ok: false, status: 0, body: String(err?.message ?? err), contentType: '' }));

    if (req.body !== undefined && method !== 'GET') {
      if (!req.headers || !Object.keys(req.headers).some((k) => k.toLowerCase() === 'content-type')) {
        request.setHeader('Content-Type', 'application/json');
      }
      request.write(String(req.body));
    }
    request.end();
  });
}
