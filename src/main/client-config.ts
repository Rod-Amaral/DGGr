import type { ClientConfig } from '../shared/ipc';

export const DEFAULT_CONFIG: ClientConfig = {
  wsUrl: 'wss://chat.destiny.gg/ws',
  cdn: 'https://cdn.destiny.gg',
  cacheKey: '',
  dggOrigin: 'https://www.destiny.gg',
  banAppealUrl: null,
  profilePhotos: {},
  amazonTags: null,
};

function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function httpsUrl(value: string | undefined, hostCheck: (host: string) => boolean): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'wss:') return null;
    if (!hostCheck(url.hostname)) return null;
    return value.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

const isDgg = (host: string) => host === 'destiny.gg' || host.endsWith('.destiny.gg');

function parseJsonMap(value: string | undefined): Record<string, string> | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  } catch {
    return null;
  }
}

/** Reads the `data-*` configuration from the `#chat-include` script tag of /embed/chat. */
export function parseClientConfig(html: string): ClientConfig {
  const tag = /<script\b[^>]*\bid=["']chat-include["'][^>]*>/i.exec(html)?.[0];
  if (!tag) return { ...DEFAULT_CONFIG };
  const attrs: Record<string, string> = {};
  for (const m of tag.matchAll(/\s(data-[\w-]+)\s*=\s*"([^"]*)"/g)) {
    attrs[m[1]!.toLowerCase()] = decodeEntities(m[2]!);
  }
  const wsUrl = httpsUrl(attrs['data-ws-url'], isDgg);
  const cdn = httpsUrl(attrs['data-cdn'], isDgg);
  const dggOrigin = httpsUrl(attrs['data-dgg-origin'], isDgg);
  const banAppeal = httpsUrl(attrs['data-ban-appeal-url'], isDgg);
  const photos = parseJsonMap(attrs['data-profile-photos']) ?? {};
  for (const [key, value] of Object.entries(photos)) {
    if (!httpsUrl(value, isDgg)) delete photos[key];
  }
  const cacheKey = (attrs['data-cache-key'] ?? '').replace(/[^\w.-]/g, '');
  return {
    wsUrl: wsUrl?.startsWith('wss:') ? wsUrl : DEFAULT_CONFIG.wsUrl,
    cdn: cdn?.startsWith('https:') ? cdn : DEFAULT_CONFIG.cdn,
    cacheKey,
    dggOrigin: dggOrigin?.startsWith('https:') ? dggOrigin : DEFAULT_CONFIG.dggOrigin,
    banAppealUrl: banAppeal,
    profilePhotos: photos,
    amazonTags: parseJsonMap(attrs['data-amazon-tags']),
  };
}
