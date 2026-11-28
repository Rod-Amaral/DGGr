import type { Chat } from '../../chat';
import { h, icon } from '../dom';

/** A popover panel. Docked menus open from the toolbar; floating ones at the cursor. */
export class Menu {
  readonly el: HTMLElement;
  readonly body: HTMLElement;
  visible = false;

  constructor(
    protected readonly chat: Chat,
    readonly name: string,
    title: string,
    readonly options: { floating?: boolean; closesOnOutside?: boolean; button?: HTMLElement; className?: string } = {},
  ) {
    this.body = h('div', { class: 'chat-menu-inner' });
    const close = h('button', { class: 'menu-close', type: 'button', title: 'Close' }, icon('close'));
    close.addEventListener('click', () => this.hide());
    const header = title ? h('div', { class: 'menu-header' }, h('h5', null, title), close) : null;
    this.el = h(
      'div',
      {
        class: ['chat-menu', options.floating ? 'floating' : 'docked', options.className],
        hidden: true,
        dataset: { menu: name },
      },
      header,
      this.body,
    );
    chat.layout.menus.append(this.el);
  }

  get closesOnOutside(): boolean {
    return this.options.closesOnOutside !== false;
  }

  show(): void {
    if (this.visible) return;
    if (!this.options.floating) closeMenus(this.chat, { except: this, all: true, docked: true });
    this.visible = true;
    this.el.hidden = false;
    this.options.button?.classList.add('active');
    this.onShow();
  }

  hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.el.hidden = true;
    this.options.button?.classList.remove('active');
    this.onHide();
  }

  toggle(): void {
    if (this.visible) this.hide();
    else this.show();
  }

  protected onShow(): void {}
  protected onHide(): void {}

  redraw(): void {}

  /** Places a floating menu near a point, kept inside the window. */
  positionAt(x: number, y: number): void {
    const root = this.chat.layout.root.getBoundingClientRect();
    this.el.style.left = '0px';
    this.el.style.top = '0px';
    const rect = this.el.getBoundingClientRect();
    const left = Math.max(4, Math.min(x - root.left, root.width - rect.width - 4));
    const top = Math.max(4, Math.min(y - root.top, root.height - rect.height - 4));
    this.el.style.left = `${left}px`;
    this.el.style.top = `${top}px`;
  }

  positionUnder(anchor: Element): void {
    const r = anchor.getBoundingClientRect();
    this.positionAt(r.right - this.el.getBoundingClientRect().width, r.bottom + 2);
  }
}

export function closeMenus(chat: Chat, opts: { all?: boolean; except?: Menu; docked?: boolean } = {}): void {
  for (const menu of chat.menus?.all() ?? []) {
    if (menu === opts.except || !menu.visible) continue;
    if (opts.docked && menu.options.floating) continue;
    if (opts.all || menu.closesOnOutside) menu.hide();
  }
}
