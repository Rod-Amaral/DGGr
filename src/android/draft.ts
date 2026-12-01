// The message being written survives Android closing DGGr in the background
// (or rebuilding its page). It's stored natively (DggNativePlugin › draftSet,
// its own file, excluded from backup) only while the app is away from the
// screen, and deleted once it's back: see PRIVACY.md.

/** Longest message kept (the native side refuses more). The server takes 512 characters. */
export const MAX_DRAFT_CHARS = 8192;

/** What to store when the app leaves the screen: the text, or '' (delete) for nothing worth keeping. */
export function draftToKeep(value: string): string {
  if (!value.trim() || value.length > MAX_DRAFT_CHARS) return '';
  return value;
}

/** The text to put back into the input on start, or null to leave it (empty draft, or something typed already). */
export function draftToRestore(current: string, saved: string): string | null {
  if (!saved.trim() || current.trim()) return null;
  return saved;
}
