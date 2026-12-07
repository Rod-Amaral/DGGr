import type { Chat } from '../chat';
import { linkPreviewTarget, type InlinePreviewTarget, type LinkPreviewTarget } from '../core/text/link-preview';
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
    // The official client fetches posts on hover. DGGr first shows a local per-post consent dialog.
    output.addEventListener('click', (event) => {
      const a =
        event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a.externallink[href]') : null;
      if (
        !a ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const target = this.target(a);
      if (target?.kind !== 'x') return;
      event.preventDefault();
      this.leave();
      this.offerXPost(a, target.value);
    });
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
        if (target && target.kind !== 'x') this.enter(a, target);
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
    if (!target || target.kind === 'x') return;
    e.preventDefault();
    this.enter(a, target, true);
  }

  private offerXPost(link: HTMLAnchorElement, id: string): void {
    const status = h('p', { role: 'status' });
    const load = h('button', { type: 'button', class: 'btn btn-primary', name: 'load-x-post' }, 'Load X post');
    const cancel = h('button', { type: 'button', class: 'btn', name: 'cancel-x-post', autofocus: true }, 'Cancel');
    const browser = h('button', { type: 'button', class: 'btn', name: 'open-x-post' }, 'Open on X');
    const privacy = h(
      'button',
      { type: 'button', class: 'link-btn', name: 'x-privacy' },
      'X privacy and opt-out instructions',
    );
    const dialog = h(
      'dialog',
      { class: 'x-post-consent', 'aria-labelledby': 'x-post-title', 'aria-describedby': 'x-post-data' },
      h('h3', { id: 'x-post-title' }, 'Preview this X post?'),
      h(
        'p',
        { id: 'x-post-data' },
        'Loading the post connects to X. X can receive the post ID, your IP address, browser and operating system details, information about the page displaying the post, and applicable cookies.',
      ),
      h(
        'p',
        null,
        'X may use this information for personalization and interest-based advertising. To opt out, turn off those options in your X settings.',
      ),
      privacy,
      status,
      h('div', { class: 'btn-row' }, cancel, browser, load),
    );
    const stopWatching = link.closest('.msg-source-kick')
      ? this.chat.mainWindow.on('remove', () => {
          if (!link.isConnected) dialog.close();
        })
      : undefined;
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    dialog.addEventListener(
      'close',
      () => {
        stopWatching?.();
        dialog.remove();
        if (link.isConnected) link.focus({ preventScroll: true });
      },
      { once: true },
    );
    cancel.addEventListener('click', () => dialog.close());
    privacy.addEventListener('click', () =>
      this.chat.bridge.openExternal('https://help.x.com/en/personalization-data-settings'),
    );
    browser.addEventListener('click', () => {
      dialog.close();
      this.chat.bridge.openExternal(`https://x.com/i/status/${id}`);
    });
    load.addEventListener('click', async () => {
      load.disabled = true;
      if (await this.chat.bridge.openXPost(id).catch(() => false)) dialog.close();
      else {
        status.textContent = 'The preview could not open. Try again or choose Open on X.';
        load.disabled = false;
      }
    });
    this.chat.layout.root.append(dialog);
    dialog.showModal();
  }

  private build(target: InlinePreviewTarget): Promise<HTMLElement | null> {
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

  private async make({ kind, value }: InlinePreviewTarget): Promise<HTMLElement> {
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
    return h('div', { class: 'link-preview' }, await loadImage(value));
  }

  private enter(a: HTMLAnchorElement, target: InlinePreviewTarget, tapped = false): void {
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
