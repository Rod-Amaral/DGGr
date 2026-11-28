import type { Chat } from '../chat';
import type { MsgData } from '../core/protocol';
import { Store } from '../core/settings';
import { ChatUser } from '../core/user';
import { h, icon } from './dom';
import { UserMessage } from './messages';

const DISMISSED_KEY = 'chat.pinnedmessage';

function wasDismissed(uuid: string): boolean {
  return !!Store.read<Record<string, boolean>>(DISMISSED_KEY)?.[uuid];
}

function dismiss(uuid: string): void {
  const stored = Store.read<Record<string, boolean>>(DISMISSED_KEY) ?? {};
  stored[uuid] = true;
  Store.write(DISMISSED_KEY, stored);
}

/** The message a moderator pinned above chat. */
export class PinnedView {
  private uuid: string | null = null;
  private message: UserMessage | null = null;

  constructor(private readonly chat: Chat) {}

  onPin(data: MsgData): void {
    if (!data || (data.uuid && data.uuid === this.uuid)) return;
    this.clear();
    if (!data.data) return;
    const user = this.chat.users.get(String(data.nick).toLowerCase()) ?? new ChatUser(data);
    this.uuid = String(data.uuid ?? '');
    const msg = new UserMessage(String(data.data), user, data.timestamp, 'PINNED');
    msg.mentioned = this.chat.extractNicks(msg.message).filter((n) => this.chat.users.has(n.toLowerCase()));
    msg.el = msg.render(this.chat);
    msg.el.classList.add('msg-pinned');
    msg.el.querySelector('.features')?.remove();
    this.message = msg;
    this.render(!wasDismissed(this.uuid));
  }

  private render(visible: boolean): void {
    const frame = this.chat.layout.pinned;
    const msg = this.message;
    if (!msg) return;
    const close = h('button', { class: 'pin-btn', type: 'button', title: 'Hide pinned message' }, icon('close'));
    close.addEventListener('click', () => {
      if (this.uuid) dismiss(this.uuid);
      this.setVisible(false);
    });
    const show = h('button', { class: 'pin-show', type: 'button', title: 'Show pinned message' }, icon('pin'));
    show.addEventListener('click', () => this.setVisible(true));
    const actions = h('div', { class: 'pin-actions' });
    if (this.chat.hasModPowers()) {
      const unpin = h('button', { class: 'pin-btn', type: 'button', title: 'Unpin message' }, icon('trash'));
      unpin.addEventListener('click', () => this.chat.cmdUNPIN());
      actions.append(unpin);
    }
    actions.append(close);
    frame.replaceChildren(
      h('div', { class: 'pinned-card' }, h('div', { class: 'pinned-label' }, icon('pin'), 'Pinned'), msg.el, actions),
      show,
    );
    this.setVisible(visible);
  }

  setVisible(visible: boolean): void {
    const frame = this.chat.layout.pinned;
    frame.classList.toggle('active', !!this.message);
    frame.classList.toggle('collapsed', !visible);
    const win = this.chat.getActiveWindow();
    if (win.wasPinned) win.scrollBottom();
  }

  /** Hidden while an event card is open over chat. */
  setSuppressed(suppressed: boolean): void {
    this.chat.layout.pinned.classList.toggle('suppressed', suppressed);
  }

  clear(): void {
    this.uuid = null;
    this.message = null;
    const frame = this.chat.layout.pinned;
    frame.replaceChildren();
    frame.classList.remove('active', 'collapsed');
  }
}
