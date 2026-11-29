import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chat } from '../src/renderer/chat';
import { MutedTimer } from '../src/renderer/ui/muted-timer';

describe('mute countdown', () => {
  const now = Date.UTC(2026, 0, 1);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function setup() {
    const mainWindow = {};
    const setPlaceholder = vi.fn();
    const setDefaultPlaceholder = vi.fn();
    const timer = new MutedTimer({
      mainWindow,
      getActiveWindow: () => mainWindow,
      input: { setPlaceholder },
      setDefaultPlaceholder,
      user: { displayName: 'TestUser' },
    } as unknown as Chat);
    return { timer, setPlaceholder, setDefaultPlaceholder };
  }

  it('counts down only the time left on a replayed mute', () => {
    const { timer, setPlaceholder, setDefaultPlaceholder } = setup();
    timer.startFromEvent({ timestamp: now - 180_000, duration: 300 });

    expect(setPlaceholder).toHaveBeenLastCalledWith(expect.stringContaining('in 2 minutes'));
    vi.advanceTimersByTime(119_000);
    expect(timer.ticking).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(timer.ticking).toBe(false);
    expect(setDefaultPlaceholder).toHaveBeenCalledOnce();
  });

  it('leaves the placeholder alone for an expired replayed mute', () => {
    const { timer, setPlaceholder } = setup();
    timer.startFromEvent({ timestamp: now - 300_000, duration: 300 });

    expect(timer.ticking).toBe(false);
    expect(setPlaceholder).not.toHaveBeenCalled();
  });

  it('clears the countdown after a suspended renderer resumes past its expiry', () => {
    const { timer, setDefaultPlaceholder } = setup();
    timer.start(90);
    vi.setSystemTime(now + 95_000);
    vi.advanceTimersByTime(1000);

    expect(timer.ticking).toBe(false);
    expect(setDefaultPlaceholder).toHaveBeenCalledOnce();
  });
});
