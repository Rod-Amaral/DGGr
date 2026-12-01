import { describe, expect, it } from 'vitest';
import {
  CASCADE_OFFSET,
  cascadeBounds,
  MAX_CHAT_WINDOWS,
  NotificationDeduper,
  parseExtraWindows,
  parseWindowState,
  roundingCorrection,
} from '../src/main/window-set';

describe('saved chat windows', () => {
  it('keeps valid window states and rounds their numbers', () => {
    expect(parseWindowState({ bounds: { x: 10.4, y: 20, width: 400.6, height: 800 }, maximized: true })).toEqual({
      bounds: { x: 10, y: 20, width: 401, height: 800 },
      maximized: true,
    });
  });

  it('drops a position that is only half there', () => {
    expect(parseWindowState({ bounds: { x: 10, width: 400, height: 800 } })).toEqual({
      bounds: { width: 400, height: 800 },
      maximized: false,
    });
  });

  it('rejects anything that is not a window state', () => {
    for (const raw of [null, 1, 'x', {}, { bounds: null }, { bounds: { width: '400', height: 800 } }]) {
      expect(parseWindowState(raw)).toBeNull();
    }
    expect(parseWindowState({ bounds: { width: Number.NaN, height: 800 } })).toBeNull();
  });

  it('reads the extra window list, skipping bad entries and capping its length', () => {
    expect(parseExtraWindows(undefined)).toEqual([]);
    expect(parseExtraWindows({})).toEqual([]);
    const good = { bounds: { width: 400, height: 800 }, maximized: false };
    expect(parseExtraWindows([good, 'bad', null, good])).toEqual([good, good]);
    expect(parseExtraWindows(Array.from({ length: 50 }, () => good))).toHaveLength(MAX_CHAT_WINDOWS - 1);
  });
});

describe('new window position', () => {
  it('opens next to the window it came from, at the same size', () => {
    expect(cascadeBounds({ x: 100, y: 50, width: 500, height: 900 }, { width: 440, height: 860 })).toEqual({
      x: 100 + CASCADE_OFFSET,
      y: 50 + CASCADE_OFFSET,
      width: 500,
      height: 900,
    });
  });

  it('lets the system place it when there is nothing to start from', () => {
    expect(cascadeBounds(null, { width: 440, height: 860 })).toEqual({ width: 440, height: 860 });
    expect(cascadeBounds({ width: 300, height: 400 }, { width: 440, height: 860 })).toEqual({
      width: 440,
      height: 860,
    });
  });
});

describe('notifications from several windows', () => {
  it('shows the same notification once, and again after the time window', () => {
    const d = new NotificationDeduper(5000);
    expect(d.accept('mention|a|hi', 0)).toBe(true);
    expect(d.accept('mention|a|hi', 100)).toBe(false);
    expect(d.accept('mention|a|other', 100)).toBe(true);
    expect(d.accept('mention|a|hi', 5000)).toBe(true);
  });
});

describe('window size rounding at fractional display scales', () => {
  it('leaves a window that got the size it asked for', () => {
    expect(roundingCorrection({ width: 500, height: 640 }, { width: 500, height: 640 })).toBeNull();
  });

  it('takes the rounding error off (125 %: 500 px came out 504)', () => {
    expect(roundingCorrection({ width: 500, height: 640 }, { width: 504, height: 640 })).toEqual({
      width: 496,
      height: 640,
    });
    expect(roundingCorrection({ width: 457, height: 611 }, { width: 459, height: 612 })).toEqual({
      width: 455,
      height: 610,
    });
  });

  it('ignores large differences, which are not rounding', () => {
    expect(roundingCorrection({ width: 2400, height: 1600 }, { width: 1920, height: 1040 })).toBeNull();
    expect(roundingCorrection({ width: 500, height: 640 }, { width: 500, height: 700 })).toBeNull();
  });
});
