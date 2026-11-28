import type { Chat } from '../chat';
import { youtubeIdRegex } from '../core/regex';
import { h } from './dom';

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
const X_POST = /^\/\w{1,15}\/status\/(\d{2,19})/;

export function imagePreviewUrl(href: string, previewAll: boolean): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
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
    if (!X_HOSTS.has(url.hostname)) return null;
    return url.pathname.match(X_POST)?.[1] ?? null;
  } catch {
    return null;
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = h('img', { class: 'link-preview__image', alt: '', referrerpolicy: 'no-referrer' });
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image failed'));
    img.src = src;
  });
}

/** Hover tooltips for YouTube videos, X posts and images. */
export class LinkPreview {
  private tip: HTMLElement;
  private cache = new Map<string, Promise<HTMLElement | null>>();
  private current: HTMLAnchorElement | null = null;

  constructor(private readonly chat: Chat) {
    this.tip = h('div', { class: 'link-preview-tip', hidden: true });
    chat.layout.root.append(this.tip);
    chat.layout.outputFrame.addEventListener('mouseover', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a.externallink');
      if (a && a !== this.current) void this.enter(a);
    });
    chat.layout.outputFrame.addEventListener('mouseout', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a.externallink');
      if (a && a === this.current && !a.contains(e.relatedTarget as Node)) this.leave();
    });
    chat.layout.outputFrame.addEventListener('scroll', () => this.leave(), true);
  }

  private build(a: HTMLAnchorElement): Promise<HTMLElement | null> {
    const href = a.href;
    const flagged = a.matches('.nsfw-link, .nsfl-link, .spoilers-link');
    const key = `${href}|${this.chat.bool('previewallimages')}|${flagged}`;
    let p = this.cache.get(key);
    if (!p) {
      p = this.make(href, flagged).catch(() => null);
      this.cache.set(key, p);
      if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value!);
    }
    return p;
  }

  private async make(href: string, flagged: boolean): Promise<HTMLElement | null> {
    const yt = href.match(youtubeIdRegex);
    if (yt) {
      const r = await this.chat.api.youtubeOEmbed(yt[1]!);
      const img = r.thumbnail_url ? await loadImage(r.thumbnail_url).catch(() => null) : null;
      return h(
        'div',
        { class: 'link-preview' },
        img,
        h('strong', { class: 'link-preview__title' }, r.title),
        h('span', null, r.author_name),
      );
    }
    if (flagged) return null;
    const xid = xPostId(href);
    if (xid) {
      const post = await this.chat.api.xPost(xid);
      const author = (post.author ?? {}) as { name?: string; screen_name?: string };
      const media = ((post.media as { all?: { type?: string; url?: string; thumbnail_url?: string }[] } | undefined)
        ?.all ?? [])[0];
      const mediaUrl = media?.type === 'photo' ? media.url : media?.thumbnail_url;
      return h(
        'div',
        { class: 'link-preview' },
        h('strong', { class: 'link-preview__title' }, String(author.name ?? '')),
        h('span', null, `@${String(author.screen_name ?? '')}`),
        post.text ? h('p', { class: 'link-preview__text' }, String(post.text)) : null,
        mediaUrl && /^https:/.test(mediaUrl) ? await loadImage(mediaUrl).catch(() => null) : null,
      );
    }
    const img = imagePreviewUrl(href, this.chat.bool('previewallimages'));
    if (img) return h('div', { class: 'link-preview' }, await loadImage(img));
    return null;
  }

  private async enter(a: HTMLAnchorElement): Promise<void> {
    this.current = a;
    const content = await this.build(a);
    if (this.current !== a || !content || !a.isConnected) return;
    this.tip.replaceChildren(content.cloneNode(true));
    this.tip.hidden = false;
    const r = a.getBoundingClientRect();
    const root = this.chat.layout.root.getBoundingClientRect();
    const tr = this.tip.getBoundingClientRect();
    let top = r.top - root.top - tr.height - 6;
    if (top < 4) top = r.bottom - root.top + 6;
    const left = Math.max(4, Math.min(r.left - root.left, root.width - tr.width - 4));
    this.tip.style.left = `${left}px`;
    this.tip.style.top = `${top}px`;
  }

  private leave(): void {
    this.current = null;
    this.tip.hidden = true;
  }
}
