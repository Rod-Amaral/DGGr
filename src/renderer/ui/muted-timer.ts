import type { Chat } from '../chat';
import { humanizeFromNow } from '../core/time';

/** Shows "you are muted, you can chat again in ..." in the input. */
export class MutedTimer {
  ticking = false;
  private endsAt = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly chat: Chat) {}

  startFromEvent({ timestamp, duration }: { timestamp?: number; duration?: number }): void {
    if (timestamp === undefined || duration === undefined || !(duration > 0)) return;
    // Replayed events keep their original deadline, even if part of the mute has already elapsed.
    this.startUntil(Number(timestamp) + duration * 1000);
  }

  start(seconds: number): void {
    this.startUntil(Date.now() + seconds * 1000);
  }

  private startUntil(deadline: number): void {
    if (!Number.isFinite(deadline) || deadline <= Date.now()) return;
    this.endsAt = deadline;
    this.ticking = true;
    if (this.timer === null) this.timer = setInterval(() => this.updatePlaceholder(), 1000);
    this.updatePlaceholder();
  }

  stop(): void {
    if (!this.ticking) return;
    this.ticking = false;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.endsAt = 0;
    this.chat.setDefaultPlaceholder();
  }

  readable(): string {
    return humanizeFromNow(Math.ceil((this.endsAt - Date.now()) / 1000));
  }

  updatePlaceholder(): void {
    if (!this.ticking) return;
    if (this.endsAt <= Date.now()) {
      this.stop();
      return;
    }
    if (this.chat.getActiveWindow() !== this.chat.mainWindow) return;
    this.chat.input.setPlaceholder(
      `Sorry, ${this.chat.user.displayName}, you are muted. You can chat again ${this.readable()}.`,
    );
  }
}
