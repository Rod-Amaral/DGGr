// Pure helpers for several chat windows: the saved window list, where a new
// window goes, and keeping the same notification from showing once per window.
// No Electron imports, so the logic is unit-tested in test/window-set.test.ts.

export interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

export interface WindowState {
  bounds: WindowBounds;
  maximized: boolean;
}

/** Chat windows open at once, including the first (each has its own chat connection). */
export const MAX_CHAT_WINDOWS = 8;
/** How far a new window is shifted from the one it was opened from. */
export const CASCADE_OFFSET = 32;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A saved window state, checked; null for anything that isn't one. */
export function parseWindowState(raw: unknown): WindowState | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { bounds?: unknown; maximized?: unknown };
  const b = r.bounds as Partial<Record<keyof WindowBounds, unknown>> | null | undefined;
  if (!b || typeof b !== 'object' || !finite(b.width) || !finite(b.height)) return null;
  const bounds: WindowBounds = { width: Math.round(b.width), height: Math.round(b.height) };
  if (finite(b.x) && finite(b.y)) {
    bounds.x = Math.round(b.x);
    bounds.y = Math.round(b.y);
  }
  return { bounds, maximized: r.maximized === true };
}

/** The extra windows (after the first) saved in window-settings.json, checked and capped. */
export function parseExtraWindows(raw: unknown): WindowState[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(parseWindowState)
    .filter((s): s is WindowState => s !== null)
    .slice(0, MAX_CHAT_WINDOWS - 1);
}

/** Bounds for a new window opened from `from`: same size, shifted down and right. */
export function cascadeBounds(from: WindowBounds | null, fallback: WindowBounds): WindowBounds {
  if (!from || !finite(from.x) || !finite(from.y)) return { width: fallback.width, height: fallback.height };
  return { x: from.x + CASCADE_OFFSET, y: from.y + CASCADE_OFFSET, width: from.width, height: from.height };
}

/** Larger differences aren't rounding: e.g. Windows fitting a window to a smaller screen. */
const MAX_ROUNDING_PX = 8;

/**
 * The size to ask for so a window ends up `want` big, given what it got when
 * asked for `want` (`got`); null if it's right already.
 *
 * At fractional display scales (e.g. 125 %), Windows converts sizes to whole
 * pixels and back, so a window created or resized to 500 px can come out
 * 502-504 px wide. That size was then saved on the next move and came back
 * wider again at the next start: windows crept wider with every restart.
 * Asking once more with the error taken off lands within a pixel and stays
 * there. Only small differences count as rounding.
 */
export function roundingCorrection(
  want: { width: number; height: number },
  got: { width: number; height: number },
): { width: number; height: number } | null {
  const dw = got.width - want.width;
  const dh = got.height - want.height;
  if ((dw === 0 && dh === 0) || Math.abs(dw) > MAX_ROUNDING_PX || Math.abs(dh) > MAX_ROUNDING_PX) return null;
  return { width: want.width - dw, height: want.height - dh };
}

/**
 * Every chat window is connected to the same chat, so a mention or whisper
 * reaches all of them and each asks for a notification. Only the first one
 * within `windowMs` is shown.
 */
export class NotificationDeduper {
  private recent = new Map<string, number>();

  constructor(private readonly windowMs = 5000) {}

  /** True if this notification should be shown now. */
  accept(key: string, now = Date.now()): boolean {
    for (const [k, at] of this.recent) if (now - at >= this.windowMs) this.recent.delete(k);
    if (this.recent.has(key)) return false;
    this.recent.set(key, now);
    return true;
  }
}
