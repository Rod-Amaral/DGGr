// The icon at the start of the message box saying where a message goes
// (power-user chats): destiny.gg, Kick, YouTube, or DGGr's own icon for "All".
// Shown only while more than one chat can be sent to. Clicking it (or tapping,
// on touch screens) moves to the next target; Ctrl+. and Ctrl+Shift+. are
// handled by the chat (chat.ts).

import { SOURCE_LABELS, type SendTarget } from '../../shared/external-chats';
import { h } from './dom';
import { sourceIcon } from './messages';

export class SendTargetButton {
  readonly el: HTMLButtonElement;
  private current: SendTarget | null = null;

  constructor(
    private readonly wrap: HTMLElement,
    onClick: () => void,
  ) {
    this.el = h('button', { type: 'button', class: 'send-target', hidden: true });
    this.el.addEventListener('click', (e) => {
      e.preventDefault();
      onClick();
    });
    wrap.prepend(this.el);
  }

  render(target: SendTarget, visible: boolean): void {
    this.el.hidden = !visible;
    this.el.disabled = !visible;
    this.wrap.classList.toggle('has-send-target', visible);
    if (!visible || target === this.current) return;
    this.current = target;
    this.el.dataset.target = target;
    const label = target === 'all' ? 'Sending to all chats' : `Sending to ${SOURCE_LABELS[target]}`;
    this.el.title = `${label}. Click, or press Ctrl+., to change; Ctrl+Shift+. sends to all chats.`;
    this.el.setAttribute('aria-label', label);
    this.el.replaceChildren(sourceIcon(target));
  }
}
