import { Emitter } from '../core/emitter';
import { WINDOW_TAG_COLORS } from '../core/strings';
import { h } from './dom';
import { ComboMessage, type ChatMessage, type RenderContext } from './messages';

const PIN_TOLERANCE_PX = 30;
/** Away and scrolled up: how far past maxlines the scrollback may grow before it's trimmed anyway. */
const AWAY_SLACK_LINES = 500;
/** Lines kept before a notified mention, so opening it shows what led up to it. */
const KEEP_CONTEXT_LINES = 30;
/** Kept mentions are dropped (oldest first) once the scrollback is this far past maxlines. */
const KEEP_LIMIT_LINES = 1500;
const REVEAL_MS = 2500;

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
  /** The app is in the background (Android): no scrolling per line, and the scrollback stays bounded. */
  private away = false;
  /** Scrolled-up lines were trimmed while away: the reader's place is gone. */
  private lostPlace = false;
  /** Mentions notified while away, oldest first: they and the lines before them aren't trimmed. */
  private kept: ChatMessage[] = [];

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
      // While away, lines aren't scrolled into view, so the position says nothing about the reader.
      if (!this.visible || this.away) return;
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
    this.kept = this.kept.filter((message) => message !== last);
    this.lastmessage = this.messages[this.messages.length - 1] ?? null;
    this.emit('remove', [last]);
  }

  removeMessage(message: ChatMessage): void {
    this.removeMessages(new Set([message]));
  }

  /** Expiration and disconnection also release any reference held for notification navigation. */
  removeMessages(removed: ReadonlySet<ChatMessage>): void {
    if (!removed.size) return;
    this.messages = this.messages.filter((message) => !removed.has(message));
    this.kept = this.kept.filter((message) => !removed.has(message));
    this.lastmessage = this.messages.at(-1) ?? null;
    for (const message of removed) message.remove();
    this.emit('remove', [...removed]);
  }

  update(forcePin = false): void {
    if (forcePin) this.wasPinned = true;
    // Reading scrollHeight forces a layout: not for every line on a hidden page.
    if (this.away) return this.scheduleCleanup();
    if (this.wasPinned) this.scrollBottom();
  }

  /**
   * The app left the screen or came back. Returns whether the reader's place
   * was trimmed away meanwhile (then the latest lines are the place to be).
   */
  setAway(away: boolean): boolean {
    if (away === this.away) return false;
    this.away = away;
    if (away) {
      this.lostPlace = false;
      return false;
    }
    const lost = this.lostPlace;
    this.lostPlace = false;
    this.update();
    return lost;
  }

  /** Keep a notified mention and the lines before it until its notification is opened. */
  keep(message: ChatMessage): void {
    this.kept.push(message);
  }

  releaseKept(): void {
    this.kept = [];
    this.scheduleCleanup();
  }

  /** Scroll a line into the middle of the view and flash it (a notification was opened). */
  reveal(message: ChatMessage): void {
    const el = message.el;
    if (!el?.isConnected) return;
    el.scrollIntoView({ block: 'center' });
    this.wasPinned = this.pinned;
    this.el.classList.toggle('chat-unpinned', !this.wasPinned);
    el.classList.remove('msg-revealed');
    void el.offsetWidth; // restart the animation
    el.classList.add('msg-revealed');
    setTimeout(() => el.classList.remove('msg-revealed'), REVEAL_MS);
  }

  scrollBottom(): void {
    this.lines.scrollTop = this.lines.scrollHeight;
    this.wasPinned = true;
    this.el.classList.remove('chat-unpinned');
    // The chat may have gone quiet since the reader scrolled away.
    this.scheduleCleanup();
  }

  /** Trim scrollback to `maxlines`, but never while the user reads history (unless away for long). */
  private scheduleCleanup(): void {
    if (this.cleanupTimer || this.maxlines <= 0 || this.messages.length <= this.trimFloor()) return;
    this.cleanupTimer = setTimeout(() => {
      this.cleanupTimer = null;
      this.cleanup();
    }, 250);
  }

  /** Below this many lines nothing is trimmed. */
  private trimFloor(): number {
    if (this.wasPinned) return this.maxlines;
    // Scrolled up: never while on screen. Away, only once far past the limit, so a
    // quick trip out of the app keeps the reader's place but hours away stay bounded.
    return this.away ? this.maxlines + AWAY_SLACK_LINES : Infinity;
  }

  cleanup(): void {
    if (this.maxlines <= 0 || this.messages.length <= this.trimFloor()) return;
    const excess = Math.min(this.messages.length - this.maxlines, this.keptBoundary());
    if (excess <= 0) return;
    if (!this.wasPinned) this.lostPlace = true;
    const removed = this.messages.splice(0, excess);
    for (const m of removed) m.remove();
    this.emit('remove', removed);
  }

  /** How many of the oldest lines can go without cutting into a kept mention's context. */
  private keptBoundary(): number {
    while (this.kept.length > 0) {
      const index = this.messages.indexOf(this.kept[0]!);
      // Gone already, or keeping it would let the scrollback grow without bound.
      if (index < 0 || this.messages.length - this.maxlines > KEEP_LIMIT_LINES) {
        this.kept.shift();
        continue;
      }
      return Math.max(0, index - KEEP_CONTEXT_LINES);
    }
    return Infinity;
  }
}
