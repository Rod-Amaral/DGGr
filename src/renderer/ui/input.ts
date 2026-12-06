import type { Chat } from '../chat';
import { Store } from '../core/settings';
import { buildSearchCriteria } from './autocomplete';
import type { ChatMessage } from './messages';

const MAX_HISTORY = 20;
const MAX_TRACKED_MENTIONS = 10;
const SERVER_MAX_CHARS = 512;

export class InputHistory {
  private history: string[];
  private index = -1;
  private lastInput = '';
  private draftCaret = 0;

  constructor(private readonly input: HTMLTextAreaElement) {
    const stored = Store.read<string[]>('chat.history');
    this.history = Array.isArray(stored) ? stored.filter((s) => typeof s === 'string') : [];
  }

  /** Returns true when the key was handled. */
  onKey(e: KeyboardEvent): boolean {
    if (!(e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      return this.show(e.key === 'ArrowUp' ? -1 : 1);
    }
    this.reset();
    return false;
  }

  reset(): void {
    this.index = -1;
  }

  private show(direction: -1 | 1): boolean {
    if (this.index < 0) {
      if (direction === 1 || this.history.length === 0) return false;
      const { selectionStart, selectionEnd, value } = this.input;
      // Let the textarea move the caret between draft lines before recalling history.
      if (selectionStart !== selectionEnd || value.slice(0, selectionStart).includes('\n')) return false;
      this.index = this.history.length;
      this.lastInput = value;
      this.draftCaret = selectionStart;
    }
    const index = this.index + direction;
    if (index < 0) return true;
    if (index >= this.history.length) {
      this.index = -1;
      this.input.value = this.lastInput;
      this.input.setSelectionRange(this.draftCaret, this.draftCaret);
    } else {
      this.index = index;
      const value = this.history[index]!;
      this.input.value = value;
      this.input.setSelectionRange(value.length, value.length);
    }
    return true;
  }

  add(message: string): void {
    this.reset();
    if (this.history[this.history.length - 1] === message) return;
    this.history.push(message);
    if (this.history.length > MAX_HISTORY) this.history.splice(0, this.history.length - MAX_HISTORY);
    Store.write('chat.history', this.history);
  }
}

export class ChatInput {
  readonly el: HTMLTextAreaElement;
  readonly history: InputHistory;
  /** People who recently mentioned you, for Tab on an empty word. */
  mentions: { user: string; timestamp: number }[] = [];
  private shiftDown = false;

  constructor(private readonly chat: Chat) {
    this.el = chat.layout.input;
    this.history = new InputHistory(this.el);
    const ac = () => chat.autocomplete;

    this.el.addEventListener('paste', (e) => chat.pasteUpload(e));
    this.el.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Tab') {
        e.preventDefault();
        if (ac().results.length > 0) {
          ac().select(ac().selected >= ac().results.length - 1 ? 0 : ac().selected + 1);
        } else if (this.mentions.length > 0 && this.shouldOfferMentions()) {
          ac().showMentions(buildSearchCriteria(this.el.value, this.el.selectionStart), this.mentions);
        }
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey) {
        e.preventDefault();
        ac().promoteIfSelected();
        ac().reset();
        const value = this.el.value.trim();
        if (chat.send(value)) this.setValue('');
        this.resize();
        return;
      }
      if (e.key === 'Escape' && ac().results.length > 0) {
        ac().reset();
        e.stopPropagation();
        return;
      }
      if (this.history.onKey(e)) {
        e.preventDefault();
        ac().reset();
        this.resize();
        this.updateCount();
        return;
      }
      if (e.key === 'Shift' && !this.shiftDown && ac().criteria) {
        this.shiftDown = true;
        ac().search(ac().criteria!, true);
      }
    });
    this.el.addEventListener('keyup', (e) => {
      if (e.key === 'Shift' && this.shiftDown) {
        this.shiftDown = false;
        if (ac().criteria) ac().search(ac().criteria!, false);
      }
    });
    this.el.addEventListener('input', () => {
      // Context-menu and IME edits can change a recalled line without a preceding keydown.
      this.history.reset();
      this.resize();
      this.updateCount();
      ac().promoteIfSelected();
      if (this.el.value.trim().length === 0) {
        ac().reset();
        return;
      }
      ac().search(buildSearchCriteria(this.el.value, this.el.selectionStart), this.shiftDown);
      const first = ac().results[0];
      if (first && ac().criteria && first.data === ac().criteria!.word) ac().selected = 0;
    });
    this.el.addEventListener('mouseup', () => {
      if (this.el.selectionStart !== this.el.selectionEnd) {
        ac().reset();
        return;
      }
      if (this.el.value.trim()) ac().search(buildSearchCriteria(this.el.value, this.el.selectionStart));
    });
    this.el.addEventListener('blur', () => setTimeout(() => document.activeElement !== this.el && ac().reset(), 150));
    this.resize();
  }

  private shouldOfferMentions(): boolean {
    const str = this.el.value;
    const prev = str[this.el.selectionStart - 1];
    return str.length === 0 || (prev !== undefined && /\s/.test(prev)) || (str.length === 1 && prev === '>');
  }

  trackMention(message: ChatMessage): void {
    if (!message.highlighted || message.ignored || !message.user) return;
    const user = message.user.displayName;
    this.mentions = this.mentions.filter((m) => m.user !== user);
    this.mentions.unshift({ user, timestamp: message.timestamp.valueOf() });
    if (this.mentions.length > MAX_TRACKED_MENTIONS) this.mentions.pop();
  }

  setPlaceholder(text: string): void {
    this.el.placeholder = text;
  }

  setValue(value: string, caret = value.length, { keepCompletions = false } = {}): void {
    // A completion keeps the original matches so repeated Tab can cycle through them.
    if (!keepCompletions) this.chat.autocomplete.reset();
    this.history.reset();
    this.el.value = value;
    this.el.setSelectionRange(caret, caret);
    this.resize();
    this.updateCount();
  }

  focus(): void {
    this.el.focus();
  }

  /** Inserts text at the caret (or the end), with spaces around it so it stays a separate word. */
  insertText(text: string): void {
    const value = this.el.value;
    const start = this.el === document.activeElement ? this.el.selectionStart : value.length;
    const end = this.el === document.activeElement ? this.el.selectionEnd : value.length;
    const before = value.slice(0, start);
    const after = value.slice(end);
    const lead = before && !/\s$/.test(before) ? ' ' : '';
    const trail = !after || !/^\s/.test(after) ? ' ' : '';
    const caret = before.length + lead.length + text.length + trail.length;
    this.setValue(`${before}${lead}${text}${trail}${after}`, caret);
  }

  /** Grow the textarea with its content, up to the CSS max-height. */
  resize(): void {
    const win = this.chat.getActiveWindow?.();
    const pinned = win?.wasPinned ?? true;
    this.el.style.height = 'auto';
    const max = parseFloat(getComputedStyle(this.el).maxHeight) || 160;
    const height = Math.min(this.el.scrollHeight, max);
    this.el.style.height = `${height}px`;
    this.el.style.overflowY = this.el.scrollHeight > max ? 'auto' : 'hidden';
    if (pinned) win?.scrollBottom();
  }

  private updateCount(): void {
    const len = this.el.value.length;
    const counter = this.chat.layout.charCount;
    counter.hidden = len < SERVER_MAX_CHARS - 100;
    counter.textContent = String(SERVER_MAX_CHARS - len);
    counter.classList.toggle('over', len > SERVER_MAX_CHARS);
  }

  autocompleteVisibility(): void {
    if (this.chat.setting('autocompletehelper') === false) this.chat.autocomplete.reset();
  }
}
