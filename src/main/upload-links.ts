// Finds the link a file host returns after an upload, from the host's own
// upload response (seen by the upload window's network capture). Each host
// only accepts links in its own format, so other traffic on the page can't
// put text into the chat input.
//
//   femboy.beauty  POST /api/upload            -> JSON { id, ext, origin } (link: origin/id[ext])
//   Litterbox      POST /resources/internals/api.php -> plain text https://litter.catbox.moe/<name>
//   Imgur          POST api.imgur.com/3/...    -> JSON with "link": "https://i.imgur.com/<id>.<ext>"

import type { UploadHostId } from '../shared/uploads';

export interface UploadResponse {
  host: UploadHostId;
  /** URL of the upload request. */
  url: string;
  status: number;
  body: string;
  /** femboy.beauty: the page's "append file extension" setting. */
  appendExt?: boolean;
}

function parse(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** Is this request one of the host's upload calls (whose response holds the link)? */
export function isUploadRequest(host: UploadHostId, rawUrl: string, method: string): boolean {
  if (method.toUpperCase() !== 'POST') return false;
  const u = parse(rawUrl);
  if (!u || u.protocol !== 'https:') return false;
  switch (host) {
    case 'femboy':
      return u.pathname === '/api/upload';
    case 'litterbox':
      return u.hostname === 'litterbox.catbox.moe' && u.pathname === '/resources/internals/api.php';
    case 'imgur':
      return u.hostname === 'api.imgur.com' && u.pathname.startsWith('/3/');
  }
}

const LITTERBOX_LINK = /^https:\/\/litter\.catbox\.moe\/[A-Za-z0-9]+(?:\.[A-Za-z0-9]{1,10})?$/;
const IMGUR_LINK = /https:\/\/i\.imgur\.com\/[A-Za-z0-9]{5,12}\.[A-Za-z0-9]{2,5}/g;
const FEMBOY_ID = /^[A-Za-z0-9_-]{1,64}$/;
const FEMBOY_EXT = /^\.[A-Za-z0-9]{1,10}$/;

/** The links in an upload response (empty if it isn't a successful upload). */
export function extractUploadLinks(r: UploadResponse): string[] {
  if (r.status < 200 || r.status >= 300) return [];
  const body = r.body.trim();
  switch (r.host) {
    case 'litterbox':
      return LITTERBOX_LINK.test(body) ? [body] : [];
    case 'imgur': {
      // JSON escapes "/" as "\/" sometimes.
      const found = body.replace(/\\\//g, '/').match(IMGUR_LINK) ?? [];
      return [...new Set(found)];
    }
    case 'femboy':
      return femboyLinks(r, body);
  }
}

function femboyLinks(r: UploadResponse, body: string): string[] {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return [];
  }
  if (!data || typeof data !== 'object') return [];
  const { id, ext, origin } = data as Record<string, unknown>;
  if (typeof id !== 'string' || !FEMBOY_ID.test(id)) return [];
  // The site links files on the domain it reports (users can pick one), else its own.
  const fromBody = typeof origin === 'string' ? parse(origin) : null;
  const base = fromBody && fromBody.protocol === 'https:' && fromBody.pathname === '/' ? fromBody : parse(r.url);
  if (!base || base.protocol !== 'https:') return [];
  const suffix = r.appendExt && typeof ext === 'string' && FEMBOY_EXT.test(ext) ? ext : '';
  return [`${base.origin}/${id}${suffix}`];
}
