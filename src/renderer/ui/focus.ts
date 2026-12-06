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
      const nick = target.textContent ?? '';
      if (!this.chat.bool('focusmentioned')) {
        const author = target.closest<HTMLElement>('.msg-chat')?.dataset.username;
        // A self-mention names the same target twice. Toggle it only once.
        if (author && author !== nick.toLowerCase()) this.toggleFocus(author, false, true);
      }
      this.toggleFocus(nick);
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
    const v = isFlair ? value.trim() : value.toLowerCase().trim();
    if (!v || !/^[\w-]+$/.test(v)) return;
    // Unlike the website, keep identically named flairs and users independent.
    const index = this.focused.findIndex((f) => f.value === v && f.flair === isFlair);
    if (index === -1) this.focused.push({ value: v, flair: isFlair });
    else if (!onlyAdd) this.focused.splice(index, 1);
    this.rebuild();
  }

  isFocused(): boolean {
    return this.focused.length > 0;
  }

  isFocusedOn(value: string): boolean {
    return this.focused.some((f) => !f.flair && f.value === value.toLowerCase());
  }

  clearFocus(): void {
    this.focused = [];
    this.rebuild();
  }

  private rebuild(): void {
    while (this.sheet.cssRules.length) this.sheet.deleteRule(0);
    for (const { value, flair } of this.focused) {
      const selectors = flair
        ? [`.msg-user.${CSS.escape(value)}`]
        : [
            `.msg-chat[data-username="${value}"]`,
            `.msg-giftsub[data-giftee="${value}"]`,
            `.pref-focusmentioned .msg-chat[data-mentioned~="${value}"]`,
          ];
      this.sheet.insertRule(`${selectors.join(',')}{opacity:1 !important;}`, this.sheet.cssRules.length);
    }
    this.chat.layout.root.classList.toggle('focus', this.isFocused());
  }
}
