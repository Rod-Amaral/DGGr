import type { Chat } from '../chat';
import { parseFrame } from '../core/protocol';
import { ChatUser } from '../core/user';
import { h } from './dom';
import { donationTierClass, EventMessage, tierStyle, usernameElement, type MessageType } from './messages';

interface BarEvent {
  uuid: string;
  type: MessageType;
  data: Record<string, unknown>;
  el: HTMLElement;
  interval: ReturnType<typeof setInterval> | null;
}

const BAR_TYPES = new Set<MessageType>([
  'SUBSCRIPTION',
  'GIFTSUB',
  'MASSGIFT',
  'DONATION',
  'XPOST',
  'SPOTLIGHT',
  'VESTABOARD_LEAD',
  'VESTABOARD_HOURLY',
  'VESTABOARD_RESET',
]);

/** The strip of recent paid events above chat; click one to read it. */
export class EventBar {
  private events: BarEvent[] = [];

  constructor(private readonly chat: Chat) {
    const bar = chat.layout.eventBar;
    bar.addEventListener(
      'wheel',
      (e) => {
        if (e.deltaX === 0) {
          e.preventDefault();
          bar.scrollBy({ left: e.deltaY > 0 ? 40 : -40 });
        }
      },
      { passive: false },
    );
    chat.layout.eventSelected.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this.unselect();
    });
  }

  replaceFromLines(lines: string[]): void {
    for (const e of this.events) this.dispose(e, false);
    this.events = [];
    for (const line of lines) {
      if (typeof line !== 'string') continue;
      const { event, data } = parseFrame(line);
      if (data && typeof data === 'object') this.add(event as MessageType, data as Record<string, unknown>, false);
    }
    this.sort();
    this.chat.mainWindow.update();
  }

  add(type: MessageType, data: Record<string, unknown>, animate = true): void {
    if (!BAR_TYPES.has(type)) return;
    const uuid = String(data.uuid ?? '');
    const expires = Number(data.expirationTimestamp) || 0;
    if (!uuid || this.events.some((e) => e.uuid === uuid)) return;
    if (expires && expires < Date.now()) return;
    if (data.fromMassGift) return;

    const el = h('button', {
      class: ['event-bar-event', type.toLowerCase(), animate && 'enter'],
      type: 'button',
      dataset: { uuid, unixtimestamp: String(Number(data.timestamp) || Date.now()) },
    });
    const contents = h('span', { class: 'event-contents' });
    el.append(contents);
    let label: Node;
    switch (type) {
      case 'XPOST':
        label = h('span', { class: 'user' }, `@${String(data.handle ?? '')}`);
        break;
      case 'VESTABOARD_LEAD':
      case 'VESTABOARD_HOURLY':
      case 'VESTABOARD_RESET':
        label = h('span', { class: 'user' }, String(data.submitter || 'Vestaboard'));
        break;
      default: {
        const user = new ChatUser((data.user ?? { nick: '' }) as { nick: string });
        label = usernameElement(user, this.chat);
      }
    }
    if (type === 'SUBSCRIPTION' || type === 'GIFTSUB' || type === 'MASSGIFT') {
      const style = tierStyle(Number(data.tier) || 1, this.chat.flairs);
      if (style.color) el.style.borderColor = style.color;
      if (style.rainbow) el.classList.add('rainbow-border');
    }
    if (type === 'DONATION') el.classList.add(donationTierClass(Number(data.amount) || 0));
    contents.append(h('i', { class: ['event-icon', type.toLowerCase()] }), label);

    const ev: BarEvent = { uuid, type, data, el, interval: null };
    el.addEventListener('click', () => {
      if (this.chat.layout.eventSelected.querySelector(`[data-uuid="${CSS.escape(uuid)}"]`)) this.unselect();
      else this.select(ev);
    });
    this.events.push(ev);
    this.chat.layout.eventBar.prepend(el);
    this.chat.layout.root.classList.add('has-events');

    if (expires) {
      const total = Math.max(1, expires - (Number(data.timestamp) || Date.now()));
      const tick = () => {
        const left = ((expires - Date.now()) * 100) / total;
        if (left <= 0) {
          this.remove(uuid);
          return;
        }
        contents.style.setProperty('--left', `${left}%`);
      };
      tick();
      ev.interval = setInterval(tick, 1000);
    }
  }

  private select(ev: BarEvent): void {
    const msg = new EventMessage(ev.type, ev.data);
    const el = msg.render(this.chat);
    msg.el = el;
    el.classList.add('event-bar-selected-message');
    const panel = this.chat.layout.eventSelected;
    panel.replaceChildren(el);
    panel.hidden = false;
    this.chat.pinned.setSuppressed(true);
  }

  unselect(): void {
    const panel = this.chat.layout.eventSelected;
    if (panel.hidden) return;
    panel.replaceChildren();
    panel.hidden = true;
    this.chat.pinned.setSuppressed(false);
  }

  isSelected(): boolean {
    return !this.chat.layout.eventSelected.hidden;
  }

  remove(uuid: string): void {
    const ev = this.events.find((e) => e.uuid === uuid);
    if (!ev) return;
    this.events = this.events.filter((e) => e !== ev);
    this.dispose(ev, true);
    if (this.chat.layout.eventSelected.querySelector(`[data-uuid="${CSS.escape(uuid)}"]`)) this.unselect();
  }

  private dispose(ev: BarEvent, animate: boolean): void {
    if (ev.interval) clearInterval(ev.interval);
    if (animate) {
      ev.el.classList.add('removed');
      setTimeout(() => ev.el.remove(), 300);
    } else {
      ev.el.remove();
    }
    if (this.events.length === 0) this.chat.layout.root.classList.remove('has-events');
  }

  private sort(): void {
    const bar = this.chat.layout.eventBar;
    [...bar.children]
      .sort(
        (a, b) => Number((b as HTMLElement).dataset.unixtimestamp) - Number((a as HTMLElement).dataset.unixtimestamp),
      )
      .forEach((n) => bar.appendChild(n));
  }
}
