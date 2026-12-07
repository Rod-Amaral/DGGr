import { FEEDBACK_NOTE } from '../../../shared/feedback';
import type { Chat } from '../../chat';
import type { PolicyKind } from '../../core/policy-updates';
import { renderPolicyDocument, YOUTUBE_TERMS_URL } from '../policy-document';
import { h, safeHref } from '../dom';
import { Menu } from './base';

export class AboutMenu extends Menu {
  private readonly version = h('p', { class: 'about-version', 'data-installed-version': '', 'aria-live': 'polite' });
  private readonly runtime = h('p', { class: 'muted small' });
  private readonly overview = h('div', { class: 'about-overview' });
  private readonly article = h('article', { class: 'about-document', hidden: true });
  private readonly back = h(
    'button',
    { type: 'button', class: 'btn btn-link', hidden: true, dataset: { action: 'back-to-about' } },
    'Back to About',
  );
  private readonly title: HTMLElement;
  private documentButton: HTMLButtonElement | null = null;

  constructor(chat: Chat) {
    super(chat, 'about', 'About DGGr', { className: 'about-menu' });
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'About DGGr');
    this.title = this.el.querySelector('.menu-header h5')!;
    this.title.tabIndex = -1;
    this.title.after(this.back);
    this.back.addEventListener('click', () => this.backToOverview());

    const documents = h('div', { class: 'about-documents' });
    for (const [id, label] of [
      ['terms', 'Terms of Service'],
      ['privacy', 'Privacy Policy'],
    ] as const) {
      const button = h('button', { type: 'button', class: 'btn', dataset: { action: 'show-' + id } }, label);
      button.addEventListener('click', () => this.openDocument(id));
      documents.append(button);
    }
    this.overview.append(
      this.version,
      h('p', null, 'Independent chat client for destiny.gg.'),
      this.runtime,
      documents,
      h('p', { class: 'muted small' }, FEEDBACK_NOTE),
      h('p', { class: 'muted small' }, 'Not affiliated with destiny.gg.'),
    );
    this.article.addEventListener('click', (e) => {
      const link = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!link) return;
      e.preventDefault();
      const url = safeHref(link.getAttribute('href') ?? '');
      if (this.article.dataset.aboutDocument === 'terms' && url === YOUTUBE_TERMS_URL) chat.bridge.openExternal(url);
    });
    this.body.append(this.overview, this.article);
  }

  /** Both the About buttons and a publication notice open the same offline reader. */
  openDocument(kind: PolicyKind): void {
    const source = this.chat.policies.source(kind);
    const bundledSource = document.getElementById('dggr-' + kind + '-source');
    const matchesBundle =
      source !== null &&
      bundledSource instanceof HTMLTextAreaElement &&
      source.replace(/\r\n?/g, '\n').trim() === bundledSource.value.replace(/\r\n?/g, '\n').trim();
    let content: Node;
    if (source === null || matchesBundle) {
      const template = document.getElementById('dggr-' + kind);
      if (!(template instanceof HTMLTemplateElement)) return;
      content = template.content.cloneNode(true);
    } else {
      content = renderPolicyDocument(kind, source);
    }
    this.show();
    this.article.replaceChildren(content);
    this.documentButton = this.overview.querySelector(`[data-action="show-${kind}"]`);
    this.overview.hidden = this.title.hidden = true;
    this.article.hidden = this.back.hidden = false;
    this.article.dataset.aboutDocument = kind;
    this.body.scrollTop = 0;
    const heading = this.article.querySelector('h1') ?? this.article;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }

  /** Help can reopen the overview while either document is being read. */
  open(): void {
    if (this.visible) this.backToOverview();
    else this.show();
  }

  /** Escape and Android Back leave the document before closing the menu. */
  backToOverview(): boolean {
    if (!this.visible || !this.documentButton) return false;
    const button = this.documentButton;
    this.resetOverview();
    button.focus({ preventScroll: true });
    return true;
  }

  private resetOverview(): void {
    this.documentButton = null;
    this.overview.hidden = this.title.hidden = false;
    this.article.hidden = this.back.hidden = true;
    delete this.article.dataset.aboutDocument;
    this.article.replaceChildren();
    this.body.scrollTop = 0;
  }

  protected override onShow(): void {
    this.resetOverview();
    this.title.focus({ preventScroll: true });
    // The installed version comes from the device, including while offline or when Store updates are in use.
    void this.chat.bridge.appInfo().then(
      (info) => {
        this.version.textContent = info.version ? 'Version ' + info.version : 'Version unavailable';
        this.runtime.textContent = [
          info.electron && 'Electron ' + info.electron,
          info.chrome && (info.platform === 'android' ? 'Android WebView ' : 'Chromium ') + info.chrome,
        ]
          .filter(Boolean)
          .join(' · ');
      },
      () => {
        this.version.textContent = 'Version unavailable';
        this.runtime.textContent = '';
      },
    );
  }

  override hide(): void {
    const restoreFocus = this.visible && this.el.contains(document.activeElement);
    super.hide();
    if (restoreFocus) this.chat.layout.buttons.settings.focus({ preventScroll: true });
  }
}
