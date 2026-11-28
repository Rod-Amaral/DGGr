import type { Chat } from '../chat';
import { humanizeFromNow } from '../core/time';

/** Shows "you are muted, you can chat again in ..." in the input. */
export class MutedTimer {
  ticking = false;
  private remaining = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly chat: Chat) {}

  /** Whether a (possibly old, replayed) mute is still running. */
  static isActive(mute: { timestamp?: number; duration?: number }): boolean {
    if (mute.timestamp === undefined || mute.duration === undefined) return false;
    return Number(mute.timestamp) + Number(mute.duration) * 1000 > Date.now();
  }

  start(seconds: number): void {
    if (!(seconds > 0)) return;
    this.remaining = seconds;
    if (this.ticking) {
      this.updatePlaceholder();
      return;
    }
    this.ticking = true;
    this.updatePlaceholder();
    this.timer = setInterval(() => {
      this.remaining -= 1;
      if (this.remaining <= 0) this.stop();
      else this.updatePlaceholder();
    }, 1000);
  }

  stop(): void {
    if (!this.ticking) return;
    this.ticking = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.remaining = 0;
    this.chat.setDefaultPlaceholder();
  }

  readable(): string {
    return humanizeFromNow(this.remaining);
  }

  updatePlaceholder(): void {
    if (this.chat.getActiveWindow() !== this.chat.mainWindow) return;
    this.chat.input.setPlaceholder(
      `Sorry, ${this.chat.user.displayName}, you are muted. You can chat again ${this.readable()}.`,
    );
  }
}
