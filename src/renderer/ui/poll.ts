import type { Chat } from '../chat';
import { h, icon } from './dom';

const POLL_END_TIME = 7000;

interface PollState {
  canVote: boolean;
  myVote: number;
  weighted: boolean;
  hidden: boolean;
  start: number;
  offset: number;
  time: number;
  question: string;
  options: string[];
  totals: number[];
  user: string;
  votesCast: number;
}

export class PollView {
  private poll: PollState | null = null;
  private voting = false;
  private hiddenView = true;
  private expanded = false;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private renderTimer: number | null = null;

  private readonly frame: HTMLElement;
  private readonly title: HTMLElement;
  private readonly votes: HTMLElement;
  private readonly question: HTMLElement;
  private readonly options: HTMLElement;
  private readonly timer: HTMLElement;
  private readonly timerTrack: HTMLElement;
  private readonly endMessage: HTMLElement;
  private readonly toggle: HTMLButtonElement;

  constructor(private readonly chat: Chat) {
    this.title = h('span', { class: 'poll-info' });
    this.votes = h('span', { class: 'poll-votes' });
    this.question = h('span', { class: 'poll-question' });
    this.options = h('div', { class: 'poll-options' });
    this.timer = h('div', { class: 'poll-timer-inner' });
    this.timerTrack = h('div', { class: 'poll-timer' }, this.timer);
    this.endMessage = h('span', { class: 'poll-end', hidden: true });
    this.toggle = h('button', { class: 'poll-toggle', type: 'button', title: 'Show all options' }, icon('chevron'));
    const close = h('button', { class: 'poll-close', type: 'button', title: 'Close poll' }, icon('close'));
    close.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hide();
    });
    this.toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      this.expanded = !this.expanded;
      this.updateCollapsed();
    });
    this.frame = h(
      'div',
      { class: 'poll-frame' },
      h(
        'div',
        { class: 'poll-header' },
        h('div', { class: 'poll-top' }, this.question, this.toggle, close),
        h('div', { class: 'poll-title' }, this.title, this.votes),
      ),
      this.options,
      h('div', { class: 'poll-footer' }, this.timerTrack, this.endMessage),
    );
    this.frame.addEventListener('click', () => {
      if (this.chat.layout.pollFrame.classList.contains('poll-collapsed')) {
        this.expanded = true;
        this.updateCollapsed();
      }
    });
    this.options.addEventListener('click', (e) => {
      const opt = (e.target as HTMLElement).closest<HTMLElement>('.opt');
      if (!opt || !this.voting || !this.poll) return;
      e.stopPropagation();
      if (this.poll.canVote) this.chat.source.send('CASTVOTE', { vote: opt.dataset.index });
      else this.chat.error('You have already voted!');
    });
    chat.layout.pollFrame.append(this.frame);
    new ResizeObserver(() => this.updateCollapsed()).observe(chat.layout.root);
  }

  hasPoll(): boolean {
    return this.poll !== null;
  }

  isStarted(): boolean {
    return this.voting;
  }

  canVote(): boolean {
    return !!this.poll?.canVote;
  }

  isVoteFormat(text: string): boolean {
    if (!this.poll || !/^[0-9]+$/.test(text)) return false;
    const n = parseInt(text, 10);
    return n > 0 && n <= this.poll.options.length;
  }

  show(): void {
    if (!this.hiddenView) return;
    this.hiddenView = false;
    this.chat.layout.pollFrame.classList.add('active');
    this.updateCollapsed();
    this.chat.mainWindow.update();
  }

  hide(): void {
    if (this.hiddenView) return;
    this.hiddenView = true;
    this.chat.layout.pollFrame.classList.remove('active');
    this.chat.mainWindow.update();
  }

  updateCollapsed(): void {
    const frame = this.chat.layout.pollFrame;
    if (this.hiddenView || !this.poll) return;
    frame.classList.remove('poll-collapsed', 'poll-expanded');
    const fits = this.options.scrollHeight <= this.options.clientHeight + 1;
    const collapsible = !fits || this.chat.bool('collapsepolls');
    frame.classList.toggle('poll-collapsed', collapsible && !this.expanded);
    frame.classList.toggle('poll-expanded', collapsible && this.expanded);
    this.toggle.title = this.expanded ? 'Hide options' : 'Show all options';
  }

  startPoll(data: Record<string, unknown>): void {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    const options = Array.isArray(data.options) ? data.options.map(String) : [];
    const totals = Array.isArray(data.totals) ? data.totals.map(Number) : options.map(() => 0);
    this.voting = true;
    this.poll = {
      canVote: data.canvote !== false,
      myVote: Number(data.myvote) || 0,
      weighted: !!data.weighted,
      hidden: !!data.hidden,
      start: new Date(String(data.start)).getTime(),
      offset: new Date(String(data.now)).getTime() - Date.now(),
      time: Number(data.time) || 30000,
      question: String(data.question ?? ''),
      options,
      totals,
      user: String(data.nick ?? ''),
      votesCast: Number(data.totalvotes) || 0,
    };
    if (!Number.isFinite(this.poll.start)) this.poll.start = Date.now();
    if (!Number.isFinite(this.poll.offset)) this.poll.offset = 0;
    const p = this.poll;
    const kind = p.weighted ? 'sub-weighted poll' : 'poll';
    this.title.textContent = `${p.hidden ? `Hidden ${kind}` : `${kind[0]!.toUpperCase()}${kind.slice(1)}`} started by ${p.user} for ${Math.floor(p.time / 1000)} seconds.`;
    this.question.textContent = p.question;
    this.options.replaceChildren(
      ...p.options.map((option, i) =>
        h(
          'button',
          { class: 'opt', type: 'button', title: `Vote ${option}`, dataset: { index: String(i + 1) } },
          h(
            'div',
            { class: 'opt-info' },
            h('strong', { class: 'opt-vote-number' }, String(i + 1)),
            h('span', { class: 'opt-bar-option' }, option),
            h('span', { class: 'opt-bar-value' }),
          ),
          h('div', { class: 'opt-bar' }, h('div', { class: 'opt-bar-inner' })),
        ),
      ),
    );
    this.chat.layout.pollFrame.classList.remove('poll-completed');
    this.endMessage.hidden = true;
    this.timerTrack.hidden = false;
    this.expanded = false;
    this.startTimer();
    this.renderBars();
    if (p.myVote !== 0) this.markVote(p.myVote);
    const numbers = p.totals.map((_, i) => i + 1).join(' or ');
    let message = p.weighted
      ? `A sub-weighted poll has been started. The value of your vote depends on your subscription tier. Type ${numbers} in chat to participate.`
      : `A poll has been started. Type ${numbers} in chat to participate.`;
    if (p.hidden) message += ' Results are hidden until the poll ends.';
    this.chat.info(message);
    this.show();
    this.options.scrollTop = 0;
  }

  private startTimer(): void {
    const p = this.poll!;
    const elapsed = Date.now() + p.offset - p.start;
    const remaining = Math.max(0, Math.floor(Math.min(p.time - elapsed, p.time)));
    const pct = Math.max(0, (remaining / p.time) * 100);
    this.timer.style.transition = 'none';
    this.timer.style.width = `${pct}%`;
    void this.timer.offsetWidth;
    this.timer.style.transition = `width ${remaining}ms linear`;
    this.timer.style.width = '0%';
  }

  castVote(data: { vote: number; quantity: number }): void {
    if (!this.poll) return;
    const i = Number(data.vote) - 1;
    const q = Number(data.quantity) || 0;
    if (!this.poll.hidden && i >= 0 && i < this.poll.totals.length) this.poll.totals[i]! += q;
    this.poll.votesCast += q;
    if (this.renderTimer === null) {
      this.renderTimer = window.setTimeout(() => {
        this.renderTimer = null;
        if (this.voting) this.renderBars();
      }, 100);
    }
  }

  markVote(option: number): void {
    const selected = this.options.children[option - 1];
    // A poll snapshot may use -1 for no previous vote. Keep its canvote flag until an option is confirmed.
    if (!this.poll || !selected) return;
    this.poll.canVote = false;
    selected.classList.add('opt-marked');
  }

  private renderBars(): void {
    const p = this.poll;
    if (!p) return;
    this.chat.layout.pollFrame.classList.toggle('poll-hidden', p.hidden);
    [...this.options.children].forEach((opt, i) => {
      const inner = opt.querySelector<HTMLElement>('.opt-bar-inner')!;
      const value = opt.querySelector<HTMLElement>('.opt-bar-value')!;
      if (p.hidden) {
        inner.style.width = '100%';
        value.textContent = '?';
        value.title = 'Hidden until the poll ends';
      } else {
        const pct = p.votesCast > 0 ? ((p.totals[i] ?? 0) / p.votesCast) * 100 : 0;
        (opt as HTMLElement).dataset.percentage = String(pct);
        inner.style.width = `${pct}%`;
        value.textContent = `${Math.round(pct)}% (${p.totals[i] ?? 0} votes)`;
        value.removeAttribute('title');
      }
    });
    this.votes.textContent = `${p.votesCast} votes`;
    this.updateCollapsed();
  }

  endPoll(data: Record<string, unknown> | null): void {
    this.voting = false;
    if (this.hideTimer) clearTimeout(this.hideTimer);
    const p = this.poll;
    if (!p) return;
    this.timerTrack.hidden = true;
    if (p.hidden && data && Array.isArray(data.totals)) {
      p.hidden = false;
      p.totals = data.totals.map(Number);
      p.votesCast = Number(data.totalvotes) || p.votesCast;
    }
    this.renderBars();
    this.endMessage.textContent = `Poll ended! ${p.votesCast} votes cast.`;
    this.endMessage.hidden = false;
    this.chat.layout.pollFrame.classList.add('poll-completed');
    if (p.hidden) {
      this.chat.info('The poll has ended.');
    } else {
      const winner = p.totals.reduce((max, x, i, arr) => (x > arr[max]! ? i : max), 0);
      const opt = this.options.children[winner] as HTMLElement | undefined;
      this.options.querySelectorAll('.opt-winner').forEach((o) => o.classList.remove('opt-winner'));
      opt?.classList.add('opt-winner');
      opt?.scrollIntoView({ block: 'nearest' });
      const pct = Number(opt?.dataset.percentage ?? 0);
      this.chat.info(
        pct > 0
          ? `The poll has ended. Option ${winner + 1} won with ${Math.round(pct)}% of the vote.`
          : `The poll has ended. Option ${winner + 1} won!`,
      );
    }
    this.hideTimer = setTimeout(() => this.hide(), POLL_END_TIME);
  }
}
