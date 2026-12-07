import type { Chat } from '../chat';
import { linkPreviewTarget, type LinkPreviewTarget } from '../core/text/link-preview';
import { h, safeHref } from './dom';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = h('img', { class: 'link-preview__image', alt: '', referrerpolicy: 'no-referrer' });
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image failed'));
    img.src = src;
  });
}

/** Previews for YouTube videos, X posts and images in chat. */
export class LinkPreview {
  private tip: HTMLElement;
  private cache = new Map<string, Promise<HTMLElement | null>>();
  private current: HTMLAnchorElement | null = null;
  private request = 0;

  constructor(private readonly chat: Chat) {
    this.tip = h('div', { class: 'link-preview-tip', hidden: true });
    chat.layout.root.append(this.tip);
    chat.mainWindow.on('remove', () => {
      if (this.current && !this.current.isConnected) this.leave();
    });
    const output = chat.layout.outputFrame;
    if (document.documentElement.classList.contains('platform-android')) {
      // The official client uses hover. On Android, a tap previews and a second tap opens the link.
      // Ignore synthetic mouseovers from taps so only the click changes the preview.
      document.addEventListener('click', (e) => this.tap(e));
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.leave();
      });
      output.addEventListener('scroll', () => this.followLink(), true);
    } else {
      output.addEventListener('mouseover', (e) => {
        const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a.externallink');
        if (!a || a === this.current) return;
        const target = this.target(a);
        if (target) void this.enter(a, target);
      });
      output.addEventListener('mouseout', (e) => {
        const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a.externallink');
        if (a && a === this.current && !a.contains(e.relatedTarget as Node)) this.leave();
      });
      output.addEventListener('scroll', () => this.leave(), true);
    }
  }

  private target(a: HTMLAnchorElement): LinkPreviewTarget | null {
    return linkPreviewTarget(
      a.href,
      this.chat.bool('previewallimages'),
      a.matches('.nsfw-link, .nsfl-link, .spoilers-link'),
    );
  }

  private tap(e: MouseEvent): void {
    const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a.externallink[href]') : null;
    const secondTap = a === this.current;
    this.leave();
    if (!a || !this.chat.layout.outputFrame.contains(a) || e.defaultPrevented) return;
    const href = safeHref(a.href);
    if (!href) return;
    if (secondTap) {
      e.preventDefault();
      this.chat.bridge.openExternal(href);
      return;
    }
    const target = this.target(a);
    if (!target) return;
    e.preventDefault();
    void this.enter(a, target, true);
  }

  private build(target: LinkPreviewTarget): Promise<HTMLElement | null> {
    const key = `${target.kind}:${target.value}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const pending = this.make(target).catch(() => {
      // A temporary failure should be retried. The entry may already have been replaced after eviction.
      if (this.cache.get(key) === pending) this.cache.delete(key);
      return null;
    });
    this.cache.set(key, pending);
    if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value!);
    return pending;
  }

  private async make({ kind, value }: LinkPreviewTarget): Promise<HTMLElement> {
    if (kind === 'youtube') {
      const r = await this.chat.api.youtubeOEmbed(value);
      const img = r.thumbnail_url ? await loadImage(r.thumbnail_url).catch(() => null) : null;
      return h(
        'div',
        { class: 'link-preview' },
        img,
        h('strong', { class: 'link-preview__title' }, r.title),
        h('span', null, r.author_name),
      );
    }
    if (kind === 'x') {
      const post = await this.chat.api.xPost(value);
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
    return h('div', { class: 'link-preview' }, await loadImage(value));
  }

  private enter(a: HTMLAnchorElement, target: LinkPreviewTarget, tapped = false): void {
    this.current = a;
    if (tapped) this.show(a, h('span', null, 'Loading preview…'));
    // A cached URL or a pending preview must not keep an expired Kick line or its DOM alive.
    const preview = a.closest('.msg-source-kick') ? this.make(target).catch(() => null) : this.build(target);
    void this.showPreview(++this.request, preview, tapped);
  }

  private async showPreview(request: number, preview: Promise<HTMLElement | null>, tapped: boolean): Promise<void> {
    const content = await preview;
    const a = this.current;
    if (request !== this.request || !a?.isConnected) return;
    if (content) this.show(a, content.cloneNode(true));
    else if (tapped) this.show(a, h('span', null, 'Preview unavailable'));
  }

  private show(a: HTMLAnchorElement, content: Node): void {
    this.tip.replaceChildren(content);
    this.tip.hidden = false;
    this.position(a);
  }

  private followLink(): void {
    const a = this.current;
    if (!a) return;
    // Keep the preview usable while incoming messages scroll the chat.
    const link = a.getBoundingClientRect();
    const output = this.chat.layout.outputFrame.getBoundingClientRect();
    if (!a.isConnected || link.bottom <= output.top || link.top >= output.bottom) this.leave();
    else this.position(a);
  }

  private position(a: HTMLAnchorElement): void {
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
    this.tip.replaceChildren();
  }
}
