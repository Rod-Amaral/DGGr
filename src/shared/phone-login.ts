// "Log in on your phone": the desktop app shows the user's destiny.gg login as
// a QR code, and the Android app scans it. The code carries the credentials
// themselves (session cookies or a login key), so it's treated like a
// password: shown only on request, for a short time, and it expires.
//
// Note: the expiry is enforced by DGGr, not by destiny.gg. destiny.gg's
// `rememberme` cookie is a stateless token (user id + expiry, ~1–2 months)
// that the site can't revoke, so a leaked code stays usable until then.

export const PHONE_LOGIN_PREFIX = 'dggr-login:1:';
/** How long a shown code is accepted. */
export const PHONE_LOGIN_TTL_MS = 120_000;
/** Allowed clock difference between the computer and the phone. */
const CLOCK_SKEW_MS = 60_000;

export type PhoneLogin = { kind: 'session'; sid?: string; rememberme?: string } | { kind: 'key'; key: string };

const COOKIE_VALUE = /^[^;\s]{1,4096}$/;
const LOGIN_KEY = /^[A-Za-z0-9]{10,64}$/;

function toBase64Url(text: string): string {
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): string {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  return atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
}

function valid(login: PhoneLogin): boolean {
  if (login.kind === 'key') return LOGIN_KEY.test(login.key);
  const { sid, rememberme } = login;
  if (!sid && !rememberme) return false;
  return (!sid || COOKIE_VALUE.test(sid)) && (!rememberme || COOKIE_VALUE.test(rememberme));
}

/** The text put into the QR code. */
export function encodePhoneLogin(login: PhoneLogin, now = Date.now()): string {
  if (!valid(login)) throw new Error('invalid login');
  return PHONE_LOGIN_PREFIX + toBase64Url(JSON.stringify({ ...login, exp: now + PHONE_LOGIN_TTL_MS }));
}

export type DecodedPhoneLogin = { ok: true; login: PhoneLogin } | { ok: false; error: string };

/** Reads a scanned code (phone side). */
export function decodePhoneLogin(text: string, now = Date.now()): DecodedPhoneLogin {
  const raw = String(text ?? '').trim();
  if (!raw.startsWith(PHONE_LOGIN_PREFIX)) {
    return { ok: false, error: 'That isn’t a DGGr login code. On your computer, open File › Log In on Your Phone…' };
  }
  let data: unknown;
  try {
    data = JSON.parse(fromBase64Url(raw.slice(PHONE_LOGIN_PREFIX.length)));
  } catch {
    return { ok: false, error: 'The code couldn’t be read. Show it again on your computer and rescan.' };
  }
  if (!data || typeof data !== 'object') return { ok: false, error: 'The code couldn’t be read.' };
  const d = data as Record<string, unknown>;
  const exp = typeof d.exp === 'number' ? d.exp : 0;
  if (now > exp + CLOCK_SKEW_MS || exp > now + PHONE_LOGIN_TTL_MS + CLOCK_SKEW_MS) {
    return { ok: false, error: 'This code has expired. Show a new one on your computer.' };
  }
  let login: PhoneLogin;
  if (d.kind === 'key' && typeof d.key === 'string') login = { kind: 'key', key: d.key };
  else if (d.kind === 'session') {
    login = {
      kind: 'session',
      sid: typeof d.sid === 'string' ? d.sid : undefined,
      rememberme: typeof d.rememberme === 'string' ? d.rememberme : undefined,
    };
  } else return { ok: false, error: 'The code couldn’t be read.' };
  if (!valid(login)) return { ok: false, error: 'The code doesn’t contain a valid login.' };
  return { ok: true, login };
}
