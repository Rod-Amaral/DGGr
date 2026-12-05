import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { showWindowWhenReady } from '../src/main/window-startup';

class TestWindow extends EventEmitter {
  visible = false;
  destroyed = false;

  isDestroyed = () => this.destroyed;
  isVisible = () => this.visible;
  show = vi.fn(() => {
    this.visible = true;
    this.emit('show');
  });
}

describe('initial desktop window visibility', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays hidden when closed to the tray after the first show', () => {
    const win = new TestWindow();
    showWindowWhenReady(win);
    win.emit('ready-to-show');
    expect(win.show).toHaveBeenCalledTimes(1);
    win.emit('close');
    win.visible = false;
    vi.advanceTimersByTime(5000);
    expect(win.show).toHaveBeenCalledTimes(1);
    expect(win.isVisible()).toBe(false);
  });

  it('falls back once when ready-to-show is slow', () => {
    const win = new TestWindow();
    showWindowWhenReady(win);
    vi.advanceTimersByTime(5000);
    expect(win.show).toHaveBeenCalledTimes(1);
    win.visible = false;
    win.emit('ready-to-show');
    expect(win.show).toHaveBeenCalledTimes(1);
    expect(win.isVisible()).toBe(false);
  });

  it('runs a custom first show once after the renderer is ready', () => {
    const win = new TestWindow();
    const show = vi.fn(() => win.show());
    showWindowWhenReady(win, show);
    expect(show).not.toHaveBeenCalled();
    win.emit('ready-to-show');
    vi.advanceTimersByTime(5000);
    expect(show).toHaveBeenCalledTimes(1);
    expect(win.isVisible()).toBe(true);
  });

  it('cancels startup when closed before the renderer becomes ready', () => {
    const win = new TestWindow();
    showWindowWhenReady(win);
    win.emit('close');
    win.emit('ready-to-show');
    vi.advanceTimersByTime(5000);
    expect(win.show).not.toHaveBeenCalled();
  });
});
