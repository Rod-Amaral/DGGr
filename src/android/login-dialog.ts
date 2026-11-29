// Android login sheet: a destiny.gg login key (recommended on a phone) or the
// two website session cookies. Values go straight to the native side; the web
// view never keeps them.

import { decodePhoneLogin } from '../shared/phone-login';
import { h } from '../renderer/ui/dom';

const KEY_PAGE = 'https://www.destiny.gg/profile/developer';
const LOGIN_PAGE = 'https://www.destiny.gg/login';

interface Options {
  mode: 'key' | 'cookies';
  submitKey(key: string): Promise<{ ok: boolean; error?: string }>;
  submitCookies(sid: string, rememberme: string): Promise<{ ok: boolean; error?: string }>;
  /** "Scan from desktop": the QR code DGGr on a computer shows (File › Log In on Your Phone…). */
  scanQr(): Promise<{ value?: string; cancelled?: boolean }>;
  openUrl(url: string): void;
  onLoggedIn(): void;
}

let current: HTMLElement | null = null;

/** Closes the sheet if it is open (Android back button). */
export function closeLoginDialog(): boolean {
  if (!current) return false;
  current.remove();
  current = null;
  return true;
}

export function showLoginDialog(opts: Options): void {
  closeLoginDialog();
  let mode = opts.mode;

  const status = h('p', { class: 'android-login-status', role: 'status' });
  const key = h('input', {
    type: 'password',
    class: 'form-control',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: 'Login key',
    'aria-label': 'Login key',
  });
  const sid = h('input', { type: 'password', class: 'form-control', autocomplete: 'off', placeholder: 'sid' });
  const remember = h('input', {
    type: 'password',
    class: 'form-control',
    autocomplete: 'off',
    placeholder: 'rememberme',
  });

  const scan = h('button', { type: 'button', class: 'btn btn-primary android-scan' }, 'Scan from desktop');
  const scanHelp = h(
    'p',
    { class: 'muted small' },
    'Logged in on DGGr on your computer? Open File › Log In on Your Phone… there, show the code and scan it. This gives the full login (whisper list included).',
  );
  const keyTab = h('button', { type: 'button', class: 'android-tab' }, 'Login key');
  const cookieTab = h('button', { type: 'button', class: 'android-tab' }, 'Session cookies');
  const openKeyPage = h('button', { type: 'button', class: 'link-btn' }, 'Open Profile › Developer');
  const openLogin = h('button', { type: 'button', class: 'link-btn' }, 'Open the destiny.gg login page');
  openKeyPage.addEventListener('click', () => opts.openUrl(KEY_PAGE));
  openLogin.addEventListener('click', () => opts.openUrl(LOGIN_PAGE));

  const keyPane = h(
    'div',
    { class: 'android-login-pane' },
    h(
      'p',
      null,
      'Create a login key on destiny.gg (sign in in your browser, then Profile › Developer › add a login key), copy it and paste it here.',
    ),
    openKeyPage,
    key,
    h('p', { class: 'muted small' }, 'A login key works like a password. Chat and whispers work with it.'),
  );
  const cookiePane = h(
    'div',
    { class: 'android-login-pane' },
    h(
      'p',
      null,
      'Sign in to destiny.gg in a browser that shows cookies (e.g. a desktop browser), then copy the values of the sid and rememberme cookies.',
    ),
    openLogin,
    sid,
    remember,
  );

  const reveal = h('input', { type: 'checkbox' });
  reveal.addEventListener('change', () => {
    for (const input of [key, sid, remember]) input.type = reveal.checked ? 'text' : 'password';
  });
  const cancel = h('button', { type: 'button', class: 'btn' }, 'Cancel');
  const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Log in');
  const form = h(
    'form',
    { class: 'android-login-sheet' },
    h('h3', null, 'Log in to destiny.gg'),
    scan,
    scanHelp,
    h('p', { class: 'android-or muted small' }, 'or'),
    h('div', { class: 'android-tabs' }, keyTab, cookieTab),
    keyPane,
    cookiePane,
    h('label', { class: 'setting check' }, reveal, h('span', null, 'Show values')),
    status,
    h('div', { class: 'android-login-actions' }, cancel, submit),
  );
  const overlay = h('div', { class: 'android-login-overlay' }, form);

  const setMode = (m: 'key' | 'cookies') => {
    mode = m;
    keyPane.hidden = m !== 'key';
    cookiePane.hidden = m !== 'cookies';
    keyTab.classList.toggle('active', m === 'key');
    cookieTab.classList.toggle('active', m === 'cookies');
    status.textContent = '';
  };
  scan.addEventListener('click', async () => {
    status.className = 'android-login-status';
    status.textContent = '';
    scan.disabled = true;
    try {
      const res = await opts.scanQr();
      if (res.cancelled) return;
      const decoded = decodePhoneLogin(res.value ?? '');
      if (!decoded.ok) {
        status.className = 'android-login-status err';
        status.textContent = decoded.error;
        return;
      }
      const login = decoded.login;
      const saved =
        login.kind === 'key'
          ? await opts.submitKey(login.key)
          : await opts.submitCookies(login.sid ?? '', login.rememberme ?? '');
      if (!saved.ok) {
        status.className = 'android-login-status err';
        status.textContent = saved.error ?? 'Login failed.';
        return;
      }
      closeLoginDialog();
      opts.onLoggedIn();
    } catch (err) {
      status.className = 'android-login-status err';
      status.textContent = err instanceof Error ? err.message : 'The scanner isn’t available.';
    } finally {
      scan.disabled = false;
    }
  });
  keyTab.addEventListener('click', () => setMode('key'));
  cookieTab.addEventListener('click', () => setMode('cookies'));
  cancel.addEventListener('click', () => closeLoginDialog());
  overlay.addEventListener('click', (e) => e.target === overlay && closeLoginDialog());

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    status.className = 'android-login-status';
    let res: { ok: boolean; error?: string };
    if (mode === 'key') {
      const value = key.value.trim();
      if (!value) {
        status.textContent = 'Paste your login key.';
        return;
      }
      submit.disabled = true;
      res = await opts.submitKey(value).catch(() => ({ ok: false, error: 'Could not save the key.' }));
    } else {
      const s = sid.value.trim();
      const r = remember.value.trim();
      if (!s && !r) {
        status.textContent = 'Paste at least one of the two cookies.';
        return;
      }
      submit.disabled = true;
      res = await opts.submitCookies(s, r).catch(() => ({ ok: false, error: 'Could not save the cookies.' }));
    }
    submit.disabled = false;
    if (!res.ok) {
      status.className = 'android-login-status err';
      status.textContent = res.error ?? 'Login failed.';
      return;
    }
    closeLoginDialog();
    opts.onLoggedIn();
  });

  setMode(mode);
  current = overlay;
  document.body.append(overlay);
  (mode === 'key' ? key : sid).focus();
}
