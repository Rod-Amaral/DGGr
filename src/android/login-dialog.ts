// Android login sheet. Website sign-in happens in the native window. Pasted
// or scanned values go straight to the native side without being stored here.

import { decodePhoneLogin } from '../shared/phone-login';
import { h } from '../renderer/ui/dom';
import type { WebsiteLoginResult } from './native';

const KEY_PAGE = 'https://www.destiny.gg/profile/developer';
const LOGIN_PAGE = 'https://www.destiny.gg/login?follow=%2Fprofile';

export type LoginMode = 'website' | 'key' | 'cookies';

interface Options {
  mode: LoginMode;
  startWebsiteLogin(): Promise<WebsiteLoginResult>;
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
  let busy = false;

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

  const scan = h('button', { type: 'button', class: 'btn android-scan' }, 'Scan from desktop');
  const scanHelp = h(
    'p',
    { class: 'muted small' },
    'Logged in on DGGr on your computer? Open File › Log In on Your Phone… there, show the code and scan it. This gives the full login (whisper list included).',
  );
  const websiteTab = h('button', { type: 'button', class: 'android-tab' }, 'Website');
  const keyTab = h('button', { type: 'button', class: 'android-tab' }, 'Login key');
  const cookieTab = h('button', { type: 'button', class: 'android-tab' }, 'Session cookies');
  const openKeyPage = h('button', { type: 'button', class: 'link-btn' }, 'Open Profile › Developer');
  const openLogin = h('button', { type: 'button', class: 'link-btn' }, 'Open the destiny.gg login page');
  openKeyPage.addEventListener('click', () => opts.openUrl(KEY_PAGE));
  openLogin.addEventListener('click', () => opts.openUrl(LOGIN_PAGE));

  const websitePane = h(
    'div',
    { class: 'android-login-pane' },
    h('p', null, 'Choose your sign-in provider on destiny.gg. Google sign-in opens in your browser.'),
  );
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
  const revealLabel = h('label', { class: 'setting check' }, reveal, h('span', null, 'Show values'));
  const cancel = h('button', { type: 'button', class: 'btn' }, 'Cancel');
  const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Log in');
  const form = h(
    'form',
    { class: 'android-login-sheet' },
    h('h3', null, 'Log in to destiny.gg'),
    h('div', { class: 'android-tabs', role: 'group', 'aria-label': 'Sign-in method' }, websiteTab, keyTab, cookieTab),
    websitePane,
    keyPane,
    cookiePane,
    revealLabel,
    status,
    h('div', { class: 'android-login-actions' }, cancel, submit),
    h('div', { class: 'android-login-qr' }, scan, scanHelp),
  );
  const overlay = h('div', { class: 'android-login-overlay' }, form);

  const setMode = (m: LoginMode) => {
    mode = m;
    websitePane.hidden = m !== 'website';
    keyPane.hidden = m !== 'key';
    cookiePane.hidden = m !== 'cookies';
    revealLabel.hidden = m === 'website';
    submit.textContent = m === 'website' ? 'Open sign-in page' : 'Log in';
    websiteTab.setAttribute('aria-pressed', String(m === 'website'));
    keyTab.setAttribute('aria-pressed', String(m === 'key'));
    cookieTab.setAttribute('aria-pressed', String(m === 'cookies'));
    status.className = 'android-login-status';
    status.textContent = '';
  };
  const setBusy = (value: boolean) => {
    busy = value;
    for (const button of [websiteTab, keyTab, cookieTab, scan, submit]) button.disabled = value;
  };
  const finishLogin = () => {
    if (current === overlay) closeLoginDialog();
    opts.onLoggedIn();
  };
  const showError = (error: string) => {
    status.className = 'android-login-status err';
    status.textContent = error;
  };
  scan.addEventListener('click', async () => {
    status.className = 'android-login-status';
    status.textContent = '';
    setBusy(true);
    try {
      const res = await opts.scanQr();
      if (res.cancelled) return;
      const decoded = decodePhoneLogin(res.value ?? '');
      if (!decoded.ok) {
        showError(decoded.error);
        return;
      }
      const login = decoded.login;
      const saved =
        login.kind === 'key'
          ? await opts.submitKey(login.key)
          : await opts.submitCookies(login.sid ?? '', login.rememberme ?? '');
      if (!saved.ok) {
        showError(saved.error ?? 'Login failed.');
        return;
      }
      finishLogin();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'The scanner isn’t available.');
    } finally {
      setBusy(false);
    }
  });
  websiteTab.addEventListener('click', () => setMode('website'));
  keyTab.addEventListener('click', () => setMode('key'));
  cookieTab.addEventListener('click', () => setMode('cookies'));
  cancel.addEventListener('click', () => closeLoginDialog());
  overlay.addEventListener('click', (e) => e.target === overlay && closeLoginDialog());

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    status.className = 'android-login-status';
    status.textContent = '';
    let res: WebsiteLoginResult;
    if (mode === 'website') {
      setBusy(true);
      res = await opts.startWebsiteLogin().catch(() => ({ ok: false, error: 'Could not open destiny.gg sign-in.' }));
    } else if (mode === 'key') {
      const value = key.value.trim();
      if (!value) {
        status.textContent = 'Paste your login key.';
        return;
      }
      setBusy(true);
      res = await opts.submitKey(value).catch(() => ({ ok: false, error: 'Could not save the key.' }));
    } else {
      const s = sid.value.trim();
      const r = remember.value.trim();
      if (!s && !r) {
        status.textContent = 'Paste at least one of the two cookies.';
        return;
      }
      setBusy(true);
      res = await opts.submitCookies(s, r).catch(() => ({ ok: false, error: 'Could not save the cookies.' }));
    }
    setBusy(false);
    if (res.cancelled || current !== overlay) return;
    if (res.browserLogin) {
      setMode('key');
      status.textContent = 'Finish Google sign-in in your browser, then enter a destiny.gg login key or choose Session cookies. You can also scan a login from desktop.';
      opts.openUrl(LOGIN_PAGE);
      return;
    }
    if (!res.ok) {
      showError(res.error ?? 'Login failed.');
      return;
    }
    finishLogin();
  });

  setMode(mode);
  current = overlay;
  document.body.append(overlay);
  if (mode === 'key') key.focus();
  if (mode === 'cookies') sid.focus();
}
