import { net, type Session } from 'electron';
import type { HttpRequest, HttpResponse } from '../shared/ipc';

/** Hosts the chat client may talk to. Everything else is refused. */
const ALLOWED_HOSTS = new Set([
  'www.destiny.gg',
  'destiny.gg',
  'cdn.destiny.gg',
  'r2cdn.destiny.gg',
  'api-v2.rustlesearch.dev',
  'youtube.com',
  'www.youtube.com',
  'api.fxtwitter.com',
  // New-release check: GitHub's public "latest release" of the DGGr repository (core/releases.ts).
  'api.github.com',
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
  if (!ALLOWED_HOSTS.has(url.hostname)) return null;
  return url;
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
        finish({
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
