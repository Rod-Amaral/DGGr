// Logging in with a destiny.gg login key (created at destiny.gg › Profile ›
// Developer). The chat server accepts it as the `authtoken` cookie when there
// is no session cookie; see docs/PROTOCOL.md.

import type { WsEvent } from '../shared/ipc';
import { DggSocket } from './dgg-socket';

export const LOGIN_KEY_PAGE = 'https://www.destiny.gg/profile/developer';
export const LOGIN_KEY_COOKIE = 'authtoken';

/** Login keys are alphanumeric (the chat server checks `^[A-z0-9]{10,64}$`). */
export function isPlausibleLoginKey(key: string): boolean {
  return /^[A-Za-z0-9]{10,64}$/.test(key);
}

export type KeyCheck = { ok: true; nick: string } | { ok: false; error: string };

/**
 * Connects to chat with only the login key and reads the first `ME` frame:
 * a user object means the key is valid, `ME null` means it was ignored.
 */
export function verifyLoginKey(
  key: string,
  wsUrl: string,
  userAgent: string,
  timeoutMs = 15_000,
  allowUrl?: (url: string) => boolean,
): Promise<KeyCheck> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (result: KeyCheck) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.disconnect();
      resolve(result);
    };
    const onEvent = (e: WsEvent) => {
      if (e.type === 'message') {
        const event = e.data.split(' ', 1)[0]?.toUpperCase();
        const payload = e.data.substring((event?.length ?? 0) + 1);
        if (event === 'ME') {
          let user: unknown = null;
          try {
            user = JSON.parse(payload);
          } catch {
            user = null;
          }
          const nick = user && typeof user === 'object' ? (user as { nick?: unknown }).nick : null;
          if (typeof nick === 'string' && nick) finish({ ok: true, nick });
          else
            finish({
              ok: false,
              error: "destiny.gg didn't accept this login key. Check that you copied the whole key.",
            });
        } else if (event === 'ERR') {
          let description = payload;
          try {
            description = String((JSON.parse(payload) as { description?: unknown }).description ?? payload);
          } catch {
            /* plain text */
          }
          finish({
            ok: false,
            error:
              description === 'banned'
                ? 'This account is banned from chat.'
                : `destiny.gg refused the connection (${description}).`,
          });
        }
      } else if (e.type === 'close') {
        finish({
          ok: false,
          error: 'Could not connect to destiny.gg chat. Check your internet connection and try again.',
        });
      }
    };
    const socket = new DggSocket(
      onEvent,
      async () => `${LOGIN_KEY_COOKIE}=${key}`,
      () => userAgent,
      allowUrl,
    );
    const timer = setTimeout(
      () => finish({ ok: false, error: 'destiny.gg chat did not answer in time. Try again.' }),
      timeoutMs,
    );
    void socket.connect(wsUrl);
  });
}
