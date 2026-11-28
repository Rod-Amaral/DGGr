// Which saved credentials the app uses for destiny.gg chat.
//
// The chat server reads `sid` (website session) first and only falls back to
// `authtoken` (login key) when there is no `sid`, so a stale or guest `sid`
// would hide a valid key. The app therefore keeps one login method at a time,
// and when a login key is saved it is the only credential sent to chat.

export const SESSION_COOKIES = ['sid', 'rememberme'] as const;
export const KEY_COOKIE = 'authtoken';

export type SavedLogin = 'key' | 'session' | null;

interface CookieLike {
  name: string;
  value: string;
  /** True for cookies that end with the browser session (not kept across restarts). */
  session?: boolean;
}

const NAME_OK = /^[\w!#$%&'*+.^`|~-]+$/;

function valid(c: CookieLike): boolean {
  return NAME_OK.test(c.name) && !/[;\r\n]/.test(c.value);
}

/** The Cookie header for the chat websocket. */
export function chatCookieHeader(cookies: CookieLike[]): string {
  const usable = cookies.filter(valid);
  const hasKey = usable.some((c) => c.name === KEY_COOKIE && c.value);
  const sent = hasKey ? usable.filter((c) => !(SESSION_COOKIES as readonly string[]).includes(c.name)) : usable;
  return sent.map((c) => `${c.name}=${c.value}`).join('; ');
}

/**
 * What kind of login is saved, judging by the cookies. Only credentials that
 * survive a restart count: a temporary `sid` the website hands out is not a
 * saved login.
 */
export function savedLogin(cookies: CookieLike[]): SavedLogin {
  if (cookies.some((c) => c.name === KEY_COOKIE && c.value)) return 'key';
  if (cookies.some((c) => c.name === 'rememberme' && c.value)) return 'session';
  if (cookies.some((c) => c.name === 'sid' && c.value && c.session === false)) return 'session';
  return null;
}
