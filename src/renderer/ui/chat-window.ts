import { Emitter } from '../core/emitter';
import { WINDOW_TAG_COLORS } from '../core/strings';
import { h } from './dom';
import { ComboMessage, type ChatMessage, type RenderContext } from './messages';

const PIN_TOLERANCE_PX = 30;

/** One scrollback: the main chat or a whisper conversation. */
export class ChatWindow extends Emitter<{ show: undefined; hide: undefined; remove: ChatMessage[] }> {
  readonly el: HTMLElement;
  readonly lines: HTMLElement;
  messages: ChatMessage[] = [];
  lastmessage: ChatMessage | null = null;
  visible = false;
  maxlines: number;
  tag: string;
  /** Whether the view was at the bottom before the latest change. */
  wasPinned = true;
  private resizeObserver: ResizeObserver;
  private resizeTimer: ReturnType<typeof setTimeout> | null = null;
  private cleanupTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly name: string,
    readonly label: string,
    maxlines: number,
    tag: string | undefined,
    kind: 'main' | 'whisper' = 'main',
  ) {
    super();
    this.maxlines = maxlines;
    this.tag = tag ?? WINDOW_TAG_COLORS[Math.floor(Math.random() * WINDOW_TAG_COLORS.length)]!;
    this.lines = h('div', { class: 'chat-lines', role: 'log', 'aria-live': 'off' });
    const notify = h('button', { class: 'chat-scroll-notify', type: 'button' }, 'More messages below');
    notify.addEventListener('click', () => this.scrollBottom());
    this.el = h(
      'div',
      { class: ['chat-output', kind === 'whisper' && 'chat-output-whisper'], hidden: true },
      this.lines,
      notify,
    );
    this.lines.addEventListener('scroll', () => {
      if (!this.visible) return;
      this.wasPinned = this.pinned;
      this.el.classList.toggle('chat-unpinned', !this.wasPinned);
      this.scheduleCleanup();
    });
    let pinnedBeforeResize = true;
    this.resizeObserver = new ResizeObserver(() => {
      if (!this.visible) return;
      if (this.resizeTimer === null) pinnedBeforeResize = this.wasPinned;
      else clearTimeout(this.resizeTimer);
      if (pinnedBeforeResize) this.scrollBottom();
      this.resizeTimer = setTimeout(() => {
        this.resizeTimer = null;
        this.update(pinnedBeforeResize);
      }, 100);
    });
    this.resizeObserver.observe(this.lines);
  }

  get pinned(): boolean {
    const { scrollTop, scrollHeight, clientHeight } = this.lines;
    return scrollTop >= scrollHeight - clientHeight - PIN_TOLERANCE_PX;
  }

  show(): void {
    if (this.visible) return;
    this.visible = true;
    this.el.hidden = false;
    this.emit('show', undefined);
    this.update();
  }

  hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.el.hidden = true;
    if (this.resizeTimer !== null) clearTimeout(this.resizeTimer);
    this.resizeTimer = null;
    this.emit('hide', undefined);
  }

  destroy(): void {
    this.resizeObserver.disconnect();
    if (this.resizeTimer !== null) clearTimeout(this.resizeTimer);
    if (this.cleanupTimer) clearTimeout(this.cleanupTimer);
    this.el.remove();
  }

  addMessage(ctx: RenderContext, message: ChatMessage): void {
    message.el = message.render(ctx);
    this.lines.append(message.el);
    message.afterRender(ctx);
    this.messages.push(message);
    this.lastmessage = message;
    this.scheduleCleanup();
  }

  containsMessage(message: ChatMessage): boolean {
    return this.messages.some((m) => (m instanceof ComboMessage ? m.containsMessage(message) : m.md5 === message.md5));
  }

  isContinued(message: ChatMessage, last: ChatMessage | null = this.lastmessage): boolean {
    return (
      !!last &&
      !last.target &&
      !!last.user &&
      !!message.user &&
      (!last.ignored || last.continued) &&
      last.user.username === message.user.username
    );
  }

  removeLastMessage(): void {
    const last = this.lastmessage;
    if (!last) return;
    last.remove();
    this.messages.pop();
    this.lastmessage = this.messages[this.messages.length - 1] ?? null;
    this.emit('remove', [last]);
  }

  removeMessage(message: ChatMessage): void {
    message.remove();
    this.messages = this.messages.filter((m) => m !== message);
    this.lastmessage = this.messages[this.messages.length - 1] ?? null;
    this.emit('remove', [message]);
  }

  update(forcePin = false): void {
    if (this.wasPinned || forcePin) this.scrollBottom();
  }

  scrollBottom(): void {
    this.lines.scrollTop = this.lines.scrollHeight;
    this.wasPinned = true;
    this.el.classList.remove('chat-unpinned');
    // The chat may have gone quiet since the reader scrolled away.
    this.scheduleCleanup();
  }

  /** Trim scrollback to `maxlines`, but never while the user reads history. */
  private scheduleCleanup(): void {
    if (this.cleanupTimer || !this.wasPinned || this.maxlines <= 0 || this.messages.length <= this.maxlines) return;
    this.cleanupTimer = setTimeout(() => {
      this.cleanupTimer = null;
      this.cleanup();
    }, 250);
  }

  cleanup(): void {
    if (!this.wasPinned || this.maxlines <= 0) return;
    const excess = this.messages.length - this.maxlines;
    if (excess <= 0) return;
    const removed = this.messages.splice(0, excess);
    for (const m of removed) m.remove();
    this.emit('remove', removed);
  }
}
