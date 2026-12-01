// What to do with the chat connection when DGGr comes back on screen (Android).
// Pure, so it can be unit-tested; bridge.ts applies it.

/**
 * An open socket that hasn't heard from destiny.gg for this long when you come
 * back is treated as dead. The main chat gets joins, quits and messages every
 * few seconds, so a silent minute means the connection most likely died while
 * the phone slept (a network change, an expired mobile-network mapping) and
 * neither side has noticed yet. OkHttp's ping would only catch it up to a
 * minute later, and meanwhile the chat would look connected but frozen.
 */
export const SILENT_SOCKET_MS = 60_000;

export interface ReturnState {
  /** The native side had closed the connection because the app was left (default mode). */
  wasPaused?: boolean;
  /** How long the open socket has been silent, from the native side (absent: no socket). */
  silentMs?: number;
  connected: boolean;
  connecting: boolean;
}

/**
 * Back on screen: reconnect if the connection was closed for the background,
 * dropped while the phone slept (and is waiting for a retry), or looks open but
 * has gone silent. A connection already on its way is left alone: starting over
 * would only repeat its requests.
 */
export function reconnectOnReturn(s: ReturnState): boolean {
  if (s.wasPaused === true) return true;
  if (s.connected) return typeof s.silentMs === 'number' && s.silentMs >= SILENT_SOCKET_MS;
  return !s.connecting;
}
