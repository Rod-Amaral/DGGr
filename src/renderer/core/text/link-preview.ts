import { youtubeIdRegex } from '../regex';

const IMAGE_EXT = /\.(?:png|jpe?g|gif|webp|avif)$/i;
const IMGUR_HOSTS = new Set(['imgur.com', 'www.imgur.com', 'm.imgur.com']);
const IMGUR_ID = /^\/(\w{5,8})(?:\.(?:gifv|mp4))?$/;
const SHORT_IMAGE_HOSTS = new Set([
  'catbox.moe',
  'files.catbox.moe',
  'kappa.lol',
  'gachi.gay',
  'femboy.beauty',
  'segs.lol',
]);
const SHORT_PATH = /^\/\w+$/;
const KNOWN_IMAGE_HOSTS = new Set([...IMGUR_HOSTS, 'i.imgur.com', ...SHORT_IMAGE_HOSTS, 'pbs.twimg.com']);
const X_HOSTS = new Set(['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com']);
const X_POST = /^\/(?:\w{1,15}|i\/web)\/status\/(\d{1,20})(?:\/|$)/;

export function imagePreviewUrl(href: string, previewAll: boolean): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || X_HOSTS.has(url.hostname)) return null;
  if (IMGUR_HOSTS.has(url.hostname) || url.hostname === 'i.imgur.com') {
    const m = url.pathname.match(IMGUR_ID);
    if (m) return `https://i.imgur.com/${m[1]}m.jpg`;
  }
  if (SHORT_IMAGE_HOSTS.has(url.hostname) && SHORT_PATH.test(url.pathname)) return url.href;
  if (!previewAll && !KNOWN_IMAGE_HOSTS.has(url.hostname)) return null;
  return IMAGE_EXT.test(url.pathname) ? url.href : null;
}

export function xPostId(href: string): string | null {
  try {
    const url = new URL(href);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port || !X_HOSTS.has(url.hostname))
      return null;
    return url.pathname.match(X_POST)?.[1] ?? null;
  } catch {
    return null;
  }
}

export type InlinePreviewTarget = { kind: 'youtube' | 'image'; value: string };
export type LinkPreviewTarget = InlinePreviewTarget | { kind: 'x'; value: string };

/** Decides whether the link is previewable before the Android tap can navigate. */
export function linkPreviewTarget(href: string, previewAll: boolean, flagged: boolean): LinkPreviewTarget | null {
  const yt = href.match(youtubeIdRegex);
  if (yt) return { kind: 'youtube', value: yt[1]! };
  if (flagged) return null; // YouTube previews are allowed for flagged links, as in the official client.
  const xid = xPostId(href);
  if (xid) return { kind: 'x', value: xid };
  const image = imagePreviewUrl(href, previewAll);
  return image ? { kind: 'image', value: image } : null;
}
