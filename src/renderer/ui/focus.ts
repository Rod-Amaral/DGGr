import type { Chat } from '../chat';

/**
 * Clicking a user (or flair) dims everyone else. Implemented with generated
 * CSS rules, like the website, so new messages follow the focus instantly.
 */
export class UserFocus {
  private focused: { value: string; flair: boolean }[] = [];
  private readonly sheet: CSSStyleSheet;

  constructor(private readonly chat: Chat) {
    const style = document.createElement('style');
    style.id = 'chat-focus-styles';
    document.head.appendChild(style);
    this.sheet = style.sheet!;
  }

  /** Handles a click inside the chat output. */
  toggleElement(target: HTMLElement): void {
    if (target.classList.contains('chat-user')) {
      if (!this.chat.bool('focusmentioned')) {
        const author = target.closest<HTMLElement>('.msg-chat')?.dataset.username;
        if (author) this.toggleFocus(author, false, true);
      }
      this.toggleFocus(target.textContent ?? '');
    } else if (
      target.classList.contains('user') &&
      !target.classList.contains('tier') &&
      !target.classList.contains('non-chat-user')
    ) {
      this.toggleFocus(target.textContent ?? '');
    } else if (target.classList.contains('flair')) {
      this.toggleFocus(target.dataset.flair ?? '', true);
    } else if (this.isFocused()) {
      this.clearFocus();
    }
  }

  toggleFocus(value: string, isFlair = false, onlyAdd = false): void {
    const v = value.toLowerCase().trim();
    if (!v || !/^[\w-]+$/.test(v)) return;
    const index = this.focused.findIndex((f) => f.value === v);
    if (index === -1) this.focused.push({ value: v, flair: isFlair });
    else if (!onlyAdd) this.focused.splice(index, 1);
    this.rebuild();
  }

  isFocused(): boolean {
    return this.focused.length > 0;
  }

  isFocusedOn(value: string): boolean {
    return this.focused.some((f) => f.value === value.toLowerCase());
  }

  clearFocus(): void {
    this.focused = [];
    this.rebuild();
  }

  /** Rebuild rules, e.g. after the "include mentions" setting changes. */
  rebuild(): void {
    while (this.sheet.cssRules.length) this.sheet.deleteRule(0);
    const mentions = this.chat.bool('focusmentioned');
    const types = [
      'death',
      'broadcast',
      'subscription',
      'giftsub',
      'massgift',
      'donation',
      'pinned',
      'user',
      'spotlight',
    ];
    for (const { value, flair } of this.focused) {
      let selectors: string[];
      if (flair) {
        selectors = [`.msg-user.${value}`];
      } else {
        selectors = types.map((t) => `.msg-${t}[data-username="${value}"]`);
        selectors.push(`.msg-giftsub[data-giftee="${value}"]`);
        if (mentions) selectors.push(...types.map((t) => `.msg-${t}[data-mentioned~="${value}"]`));
      }
      this.sheet.insertRule(`${selectors.join(',')}{opacity:1 !important;}`, this.sheet.cssRules.length);
    }
    this.chat.layout.root.classList.toggle('focus', this.isFocused());
  }
}
