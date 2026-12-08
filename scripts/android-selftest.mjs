// End-to-end checks of the Android app in an emulator (guest only).
//
//   npm run android:selftest            (builds the debug APK first)
//   node scripts/android-selftest.mjs   (uses the APK already built)
//
// Needs the Android SDK and an emulator (an AVD). If none is running, the
// first AVD is started headless and stopped again at the end. It refuses to
// run on a real phone unless it's named as a test device (--serial <serial>
// --test-device): it uninstalls the app (wiping its data) and drives it.
//
// Like scripts/selftest.cjs: nothing is ever sent to destiny.gg chat and no
// account is logged in. Server frames are injected locally
// (chat.source.dispatchRaw) and a logged-in user is simulated in the page.
// The page is driven through the WebView's DevTools socket, which only debug
// builds open (MainActivity).

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import testMessageReport from './test-message-report.cjs';
import checkXPostConsent from './test-x-post-consent.cjs';
import checkSoftwareNotices from './test-software-notices.cjs';
import testAbout from './test-about.cjs';
import policyTests from './test-policy-updates.cjs';
import animations from '../test/fixtures/animated-backgrounds.json' with { type: 'json' };
import chatGptSkins from '../test/fixtures/chatgpt-skins.json' with { type: 'json' };

const ROOT = join(import.meta.dirname, '..');
const APP = 'dggr.android.app';
const APK = join(ROOT, 'android/app/build/outputs/apk/debug/app-debug.apk');
const sdk =
  process.env.ANDROID_HOME || (process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Android', 'Sdk') : '');
const exe = (p) => (process.platform === 'win32' ? `${p}.exe` : p);
const ADB = join(sdk, 'platform-tools', exe('adb'));
const EMULATOR = join(sdk, 'emulator', exe('emulator'));
const CDP_PORT = 9334;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
let passed = 0;
function check(name, ok, info) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info === undefined ? '' : `  ->  ${JSON.stringify(info)}`}`);
}

function adbRaw(args, opts = {}) {
  return execFileSync(ADB, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
}
let serial = '';
const adb = (...args) => adbRaw(['-s', serial, ...args]);
const shell = (cmd) => adb('shell', cmd);

async function waitFor(fn, timeout = 20000, step = 400) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      if (await fn()) return true;
    } catch {
      /* retry */
    }
    await wait(step);
  }
  return false;
}

// --- device -------------------------------------------------------------------
let startedEmulator = null;
async function pickDevice() {
  const flag = process.argv.indexOf('--serial');
  if (flag > 0) serial = process.argv[flag + 1];
  const list = () =>
    adbRaw(['devices'])
      .split(/\r?\n/)
      .slice(1)
      .map((l) => l.split('\t'))
      .filter(([, state]) => state === 'device')
      .map(([s]) => s);
  if (!serial) serial = list().find((s) => s.startsWith('emulator-')) ?? '';
  if (!serial) {
    const avd = execFileSync(EMULATOR, ['-list-avds'], { encoding: 'utf8' }).trim().split(/\r?\n/)[0];
    if (!avd) throw new Error('No emulator running and no AVD to start (create one in Android Studio).');
    console.log(`starting emulator ${avd} (headless)…`);
    startedEmulator = spawn(EMULATOR, ['-avd', avd, '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot-save'], {
      stdio: 'ignore',
      detached: true,
    });
    await waitFor(() => (serial = list().find((s) => s.startsWith('emulator-')) ?? ''), 120000, 2000);
  }
  // Real phones only when named explicitly as a test device (never the user's own phone):
  //   node scripts/android-selftest.mjs --serial <serial> --test-device
  if (!serial.startsWith('emulator-') && !process.argv.includes('--test-device')) {
    throw new Error(
      `Refusing to run on ${serial || 'no device'}: only emulators, or a phone set aside for testing with --serial <serial> --test-device (this uninstalls the app and drives it).`,
    );
  }
  if (!list().includes(serial) && !startedEmulator) throw new Error(`${serial} is not connected (adb devices).`);
  const booted = await waitFor(() => shell('getprop sys.boot_completed') === '1', 180000, 2000);
  if (!booted) throw new Error('The emulator did not finish booting.');
}

// --- page access over the DevTools socket ---------------------------------------
let ws = null;
let msgId = 0;
async function webViewPages() {
  const targets = await (
    await fetch(`http://127.0.0.1:${CDP_PORT}/json`, { signal: AbortSignal.timeout(3000) })
  ).json();
  return targets.filter((target) => target.type === 'page');
}

async function connectPage() {
  ws?.close();
  let pid = '';
  if (!(await waitFor(() => (pid = shell(`pidof ${APP}`)), 20000))) {
    throw new Error('DGGr did not start a process on the test device');
  }
  adb('forward', `tcp:${CDP_PORT}`, `localabstract:webview_devtools_remote_${pid}`);
  let page;
  const ready = await waitFor(async () => {
    page = (await webViewPages()).find(({ url }) => /^https:\/\/localhost(?:\/|$)/.test(url));
    return !!page?.webSocketDebuggerUrl;
  }, 30000);
  if (!ready) throw new Error('DGGr’s chat WebView did not expose a DevTools target');
  ws = new WebSocket(page.webSocketDebuggerUrl, { handshakeTimeout: 5000 });
  await new Promise((res, rej) => {
    ws.once('open', res);
    ws.once('error', rej);
  });
  return pid;
}

/** Runs an async function body in the page; `c` is the chat, `b` the bridge. Times out after 15 s. */
function evaluate(body, timeout = 15000, socket = ws) {
  if (socket?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('page did not answer'));
  const id = ++msgId;
  const expression = `(async () => { const c = window.__dggChat; const b = window.dggDesktop; ${body} })()`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('message', onMessage);
      reject(new Error('page did not answer'));
    }, timeout);
    const onMessage = (raw) => {
      const msg = JSON.parse(raw);
      if (msg.id !== id) return;
      clearTimeout(timer);
      socket.off('message', onMessage);
      if (msg.result?.exceptionDetails) reject(new Error(msg.result.exceptionDetails.text));
      else resolve(msg.result?.result?.value);
    };
    socket.on('message', onMessage);
    socket.send(
      JSON.stringify({
        id,
        method: 'Runtime.evaluate',
        params: { expression, awaitPromise: true, returnByValue: true },
      }),
    );
  });
}

/**
 * Screenshot of the app's own page (not the phone's screen), when
 * DGG_ANDROID_SHOTS names a folder. Only the app page is captured.
 */
function pageShot(name) {
  const dir = process.env.DGG_ANDROID_SHOTS;
  if (!dir) return Promise.resolve();
  const id = ++msgId;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(), 10000);
    const onMessage = (raw) => {
      const msg = JSON.parse(raw);
      if (msg.id !== id) return;
      clearTimeout(timer);
      ws.off('message', onMessage);
      if (msg.result?.data) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, `${name}.png`), Buffer.from(msg.result.data, 'base64'));
      }
      resolve();
    };
    ws.on('message', onMessage);
    ws.send(JSON.stringify({ id, method: 'Page.captureScreenshot', params: { format: 'png' } }));
  });
}

/**
 * Kills the page's renderer process, as Android does when it reclaims memory
 * while DGGr is in the background. The page never answers this command.
 */
function crashRenderer() {
  ws.send(JSON.stringify({ id: ++msgId, method: 'Page.crash', params: {} }));
}

/** Attaches to the page that replaced a dead one, once it has loaded and answers. */
function reattach() {
  return waitFor(async () => {
    await connectPage();
    return evaluate('return !!c', 3000);
  }, 40000);
}

/** evaluate(), reconnecting to the page once if it stopped answering (e.g. after coming back from the background). */
async function R(body) {
  try {
    return await evaluate(body);
  } catch (err) {
    if (err.message !== 'page did not answer') throw err;
    await connectPage();
    return evaluate(body);
  }
}

/** Send one Android Back only while the intended layer owns the foreground. */
async function pressBack(before, after, timeout = 6000) {
  const ready = await waitFor(
    async () =>
      resumed() &&
      (await evaluate(`return document.hasFocus() && typeof window.__dggBack === 'function' && (${before});`, 5000)),
    timeout,
  );
  if (!ready) return false;
  shell('input keyevent KEYCODE_BACK');
  // A second key can close another layer or leave DGGr if the first key already worked.
  return waitFor(async () => resumed() && (await evaluate(`return ${after};`, 5000)), timeout);
}

const user = (nick, extra = {}) =>
  JSON.stringify({
    nick,
    roles: ['USER'],
    features: [],
    createdDate: '2020-01-01T00:00:00Z',
    timestamp: Date.now(),
    ...extra,
  });
const inject = (frame) => R(`c.source.dispatchRaw(${JSON.stringify(frame)}); return true;`);
const resumed = () => /dggr\.android\.app/.test(shell('dumpsys activity activities | grep -m1 topResumedActivity'));
const serviceRunning = () => /ChatConnectionService/.test(shell(`dumpsys activity services ${APP}`));
/**
 * Titles of DGGr's own notifications only. Other apps' notifications (on a test
 * phone: mail, messengers, …) are personal and never read or printed.
 */
function notificationTitles() {
  const titles = [];
  let ours = false;
  for (const line of shell(`dumpsys notification --noredact`).split(/\r?\n/)) {
    if (line.includes('NotificationRecord(')) ours = line.includes(`pkg=${APP} `);
    else if (ours && line.includes('android.title=')) {
      titles.push(line.trim().replace(/.*android\.title=\w+ \((.*)\).*/, '$1'));
    }
  }
  return titles;
}

async function launch() {
  shell(`am start -n ${APP}/.MainActivity`);
  const pid = await connectPage();
  await waitFor(() => R('return !!window.__dggChat'), 30000);
  return pid;
}

// --- the checks -----------------------------------------------------------------
async function main() {
  if (!existsSync(ADB)) throw new Error(`adb not found (${ADB}); set ANDROID_HOME`);
  if (!existsSync(APK)) throw new Error('No debug APK: run npm run android:apk first');
  await pickDevice();
  console.log(`device ${serial}`);

  try {
    adb('uninstall', APP);
  } catch {
    /* not installed */
  }
  adb('install', APK);
  // Start from a clean slate: Android's backup may restore an earlier install's settings.
  shell(`pm clear ${APP}`);
  shell(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`);
  shell('logcat -b crash -c');

  let pid = await launch();
  check('the app starts and the chat client loads', !!pid);
  check(
    'phone layout and native bridge are active',
    await R(
      "return document.documentElement.classList.contains('platform-android') && typeof b.ws.connect === 'function'",
    ),
  );
  check('connects to destiny.gg chat as a guest', await waitFor(() => R('return c.source.isConnected()'), 45000));
  check(
    'emotes and flairs load (through the native HTTP)',
    await waitFor(() => R('return c.emotes.prefixes.length > 50'), 30000),
  );

  await testMessageReport(R, check);

  // Send an Android touchscreen gesture to the actual WebView, including its long-press timeout.
  const gestureLine = 'Long press this guest fixture';
  await inject(`MSG ${user('GestureFixture', { id: 92018, data: gestureLine })}`);
  const longPressMs = Math.max(900, (Number(shell('settings get secure long_press_timeout')) || 500) + 300);
  await R(`
    // Center the real row even in an empty backlog, away from the pinned banner and arriving chat.
    const row = c.mainWindow.messages.find(m => m.message === ${JSON.stringify(gestureLine)}).el;
    const before = document.createElement('div');
    before.style.height = '100vh';
    const after = before.cloneNode();
    row.before(before); row.after(after);
    const { userInfo, rustleLogs } = c.api;
    c.api.userInfo = async () => ({ nick: 'GestureFixture', id: 92018, roles: [], features: [] });
    c.api.rustleLogs = async () => [];
    window.__restoreGestureProfile = () => {
      before.remove(); after.remove(); c.mainWindow.scrollBottom();
      c.api.userInfo = userInfo; c.api.rustleLogs = rustleLogs;
    };
  `);
  try {
    for (const [part, selector, menu] of [
      ['text', '.text', 'message-actions'],
      ['sender', '.user', 'user-info'],
    ]) {
      const point = await R(`
        const row = c.mainWindow.messages.find(m => m.message === ${JSON.stringify(gestureLine)})?.el;
        const target = row?.querySelector(${JSON.stringify(selector)});
        if (!target) return null;
        getSelection()?.removeAllRanges();
        target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        c.mainWindow.wasPinned = c.mainWindow.pinned;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const range = document.createRange();
        range.selectNodeContents(target);
        const rect = [...range.getClientRects()].find(r => r.width > 0 && r.height > 0);
        if (!rect) return null;
        const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
        if (!target.contains(document.elementFromPoint(x, y))) return null;
        return { x: Math.round((screenX + x) * devicePixelRatio), y: Math.round((screenY + y) * devicePixelRatio) };
      `);
      if (point) shell(`input touchscreen swipe ${point.x} ${point.y} ${point.x} ${point.y} ${longPressMs}`);
      const visible = `c.menus.get('${menu}').visible`;
      const offered =
        point &&
        (await waitFor(
          () =>
            R(`return ${visible} &&
      [...c.menus.get('${menu}').body.querySelectorAll('button')].some(b => b.getClientRects().length &&
        b.textContent.includes('Report to destiny.gg'));`),
          5000,
        ));
      check(`long-press on message ${part} opens its report action`, !!offered);
      check(`Android Back dismisses the ${part} menu and keeps chat open`, await pressBack(visible, `!(${visible})`));
    }
  } finally {
    await R('window.__restoreGestureProfile(); delete window.__restoreGestureProfile; return true');
  }

  // Rendering of injected server frames (nothing is sent).
  await inject(`MSG ${user('LinkPoster', { data: 'look nsfw https://example.com/x' })}`);
  const nsfw = await R(
    "const a = [...document.querySelectorAll('.nsfw-link')].pop(); return a ? getComputedStyle(a).borderBottomColor : null",
  );
  check('NSFW links are underlined in red', nsfw === 'rgb(255, 32, 32)', nsfw);

  await checkXPostConsent({ R, check });

  // Use a local preview response and intercept browser opens on the test device.
  await inject(
    `MSG ${user('PreviewPoster', { data: 'https://youtu.be/DGGrPreview https://example.com/preview.png' })}`,
  );
  const previewTaps = await R(`
    const links = c.layout.outputFrame.querySelectorAll('[data-username="previewposter"] a.externallink');
    const [video, image] = links;
    const tip = document.querySelector('.link-preview-tip');
    const originalOpen = b.openExternal;
    const originalPreview = c.api.youtubeOEmbed;
    const opened = [];
    b.openExternal = (url) => opened.push(url);
    c.api.youtubeOEmbed = async () => ({ title: 'Test preview', author_name: 'Test channel', thumbnail_url: '' });
    const tap = (link) => {
      let intercepted = false;
      window.addEventListener('click', (event) => {
        intercepted = event.defaultPrevented;
        event.preventDefault();
      }, { once: true });
      link.click();
      return intercepted;
    };
    try {
      video.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      video.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      const mouseoverIgnored = tip.hidden;
      const firstIntercepted = tap(video);
      // Act on the loaded preview before another frame of live chat can scroll this link away.
      const firstPreviewed = await new Promise((resolve) => {
        const observer = new MutationObserver(() => {
          if (tip.hidden || tip.querySelector('strong')?.textContent !== 'Test preview') return;
          clearTimeout(timeout);
          observer.disconnect();
          resolve(!opened.length);
        });
        const timeout = setTimeout(() => {
          observer.disconnect();
          resolve(false);
        }, 2000);
        observer.observe(tip, { childList: true });
      });
      const secondIntercepted = tap(video);
      const secondOpened = opened.length === 1 && opened[0] === video.href && tip.hidden;
      const previewDisabledOpensDirectly = !tap(image) && opened.length === 1 && tip.hidden;
      return { mouseoverIgnored, firstIntercepted, firstPreviewed, secondIntercepted, secondOpened, previewDisabledOpensDirectly };
    } finally {
      b.openExternal = originalOpen;
      c.api.youtubeOEmbed = originalPreview;
    }
  `);
  check(
    'previewable links preview on the first tap and open on the second',
    Object.values(previewTaps).every(Boolean),
    previewTaps,
  );

  const postedAmazon = 'https://www.amazon.co.uk/dp/B000?ref=a%20b&tag=author-21#reviews';
  await inject(`MSG ${user('AmazonPoster', { data: postedAmazon })}`);
  check(
    'Amazon chat links preserve the posted address',
    (await R("return c.layout.outputFrame.querySelector('[data-username=amazonposter] a.externallink')?.href;")) ===
      postedAmazon,
  );

  // A simulated login (local only), so mentions are highlighted like for a real user.
  await R(
    "c.setUser({ nick: 'AndroidTester', roles: ['USER'], features: [], createdDate: '2020-01-01T00:00:00Z' }); c.applySettings(false); return true",
  );
  await inject(`MSG ${user('Mentioner', { data: 'AndroidTester hello there' })}`);
  check(
    'mentions of you are highlighted',
    await R(
      "const m = c.mainWindow.messages.filter((x) => x.user?.username === 'mentioner').pop(); return !!m?.highlighted",
    ),
  );

  // Back gesture: closes one layer at a time.
  const emoteSheet = "c.menus.get('emotes').visible";
  const emotePreview = "c.menus.get('emote-tooltip').visible";
  const noDialog =
    "!c.updates.dialogOpen && c.layout.loginScreen.hidden && !document.querySelector('.android-login-sheet')";
  await R("c.menus.get('emotes').show(); return true");
  // Rendering the full emote grid on a software-rendered emulator can briefly delay WebView and Back events.
  const emoteUiTimeout = 30000;
  const emotesReady = await waitFor(
    () => evaluate(`return ${emoteSheet} && !!document.querySelector('[data-menu=emotes] .emote-item .emote');`, 5000),
    emoteUiTimeout,
  );
  if (!emotesReady) throw new Error('The emote sheet did not open with an emote to preview');
  const previewOpen = await R(`
    const emote = document.querySelector('[data-menu=emotes] .emote-item .emote');
    emote?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    return ${emotePreview};
  `);
  const previewClosed =
    previewOpen &&
    (await pressBack(
      `${emotePreview} && ${emoteSheet} && ${noDialog}`,
      `!${emotePreview} && ${emoteSheet}`,
      emoteUiTimeout,
    ));
  check('back closes the emote preview and keeps its sheet open', previewClosed, { previewOpen });
  if (!previewClosed) throw new Error('Back did not leave the emote sheet open with its preview closed');
  const sheetClosed = await pressBack(
    `!${emotePreview} && ${emoteSheet} && ${noDialog}`,
    `!${emotePreview} && !${emoteSheet}`,
    emoteUiTimeout,
  );
  check('back closes the emote sheet and keeps the app open', sheetClosed);
  if (!sheetClosed) throw new Error('Back did not leave the chat in the foreground with its emote sheet closed');

  await testAbout(R, check, waitFor, pressBack);

  // Website login is offered first, with the existing ways to sign in still available.
  await R('b.auth.login(); return true');
  const loginOptions = await R(`
    const sheet = document.querySelector('.android-login-sheet');
    if (!sheet) return {};
    const tabs = [...sheet.querySelectorAll('.android-tab')];
    const currentTab = () => tabs.find((tab) => tab.getAttribute('aria-pressed') === 'true')?.textContent;
    const visible = (selector) => {
      const element = sheet.querySelector(selector);
      return !!element && !element.closest('[hidden]');
    };
    const button = sheet.querySelector('button[type="submit"]');
    const website = currentTab() === 'Website' && button?.textContent === 'Open sign-in page';
    tabs.find((tab) => tab.textContent === 'Login key')?.click();
    const key = currentTab() === 'Login key' && visible('input[aria-label="Login key"]');
    tabs.find((tab) => tab.textContent === 'Session cookies')?.click();
    const cookies = currentTab() === 'Session cookies' && visible('input[placeholder="sid"]');
    const qr = sheet.querySelector('.android-scan')?.textContent === 'Scan from desktop';
    tabs.find((tab) => tab.textContent === 'Website')?.click();
    return { website, key, cookies, qr };
  `);
  check(
    'login sheet starts with website sign-in and offers a login key, session cookies and QR',
    loginOptions.website && loginOptions.key && loginOptions.cookies && loginOptions.qr,
    loginOptions,
  );

  // A fresh emulator install can open and cancel the public login page as a guest.
  // The test never selects a provider or enters any credentials.
  if (serial.startsWith('emulator-')) {
    const savedBefore = await R('return await b.auth.savedLogin()');
    await R("document.querySelector('.android-login-sheet button[type=submit]')?.click(); return true");
    const websiteLoginOpen = async () =>
      (await webViewPages()).some(({ url }) => /^https:\/\/(?:www\.)?destiny\.gg\/login(?:[/?#]|$)/.test(url));
    const opened = await waitFor(websiteLoginOpen, 12000);
    // Report only exact app-authored messages, never text or URLs from the login page.
    const loginErrors = [
      'In-app sign-in needs an updated Android System WebView. You can use another sign-in method below.',
      'Wait for the previous sign-in to close and try again.',
      'In-app sign-in is unavailable.',
      'Close the current sign-in before trying again.',
      'This page can’t open inside DGGr. Choose another sign-in method.',
      'Couldn’t load the sign-in page. Try again or use another sign-in method.',
      'The sign-in page closed. Try again or use another sign-in method.',
      'Couldn’t open in-app sign-in. Use another sign-in method.',
      'Could not open destiny.gg sign-in.',
      'Login failed.',
    ];
    const diagnostic = opened
      ? undefined
      : await R(`
        const status = document.querySelector('.android-login-status')?.textContent;
        return ${JSON.stringify(loginErrors)}.includes(status) ? status : status ? 'Unrecognized status' : 'No status';
      `);
    check('website sign-in opens the public login page in a separate WebView', opened, diagnostic);
    if (opened) {
      shell('input keyevent 4');
      const sheetReady = await waitFor(
        async () =>
          !(await websiteLoginOpen()) &&
          (await R(`
            const sheet = document.querySelector('.android-login-sheet');
            const button = sheet?.querySelector('button[type="submit"]');
            return !!button && !button.disabled && button.textContent === 'Open sign-in page';
          `)),
        12000,
      );
      check(
        'cancelling website sign-in returns to the login sheet without changing the saved login',
        sheetReady && (await R('return await b.auth.savedLogin()')) === savedBefore,
      );
      // Select the public site's Google button with the OS browser stubbed on the chat side.
      // No keys, cookies, OAuth parameters or provider page contents enter the test.
      await R(`
        window.__googleTest = { open: b.openExternal, urls: [] };
        b.openExternal = url => window.__googleTest.urls.push(url);
        document.querySelector('.android-login-sheet button[type=submit]').click();
        return true;
      `);
      let websiteSocket;
      try {
        let target;
        const found = await waitFor(async () => {
          target = (await webViewPages()).find(({ url }) =>
            /^https:\/\/(?:www\.)?destiny\.gg\/login(?:[/?#]|$)/.test(url),
          );
          return !!target;
        }, 12000);
        let selected = false;
        if (found) {
          websiteSocket = new WebSocket(target.webSocketDebuggerUrl, { handshakeTimeout: 5000 });
          await new Promise((resolve, reject) => {
            websiteSocket.once('open', resolve);
            websiteSocket.once('error', reject);
          });
          selected = await waitFor(
            () =>
              evaluate(
                `
            const button = document.querySelector('button[name=authProvider][value=google]');
            if (!button) return false;
            setTimeout(() => button.click(), 0);
            return true;
          `,
                3000,
                websiteSocket,
              ),
            12000,
          );
        }
        const continued =
          selected &&
          (await waitFor(
            () =>
              R(`
          const sheet = document.querySelector('.android-login-sheet');
          return window.__googleTest.urls.length === 1 &&
            window.__googleTest.urls[0] === 'https://www.destiny.gg/login?follow=%2Fprofile' &&
            !sheet?.querySelector('input[aria-label="Login key"]')?.closest('[hidden]') &&
            !!sheet?.querySelector('.android-scan') && /Finish Google sign-in/.test(sheet?.textContent || '');
        `),
            15000,
          ));
        check(
          'Google opens a fresh browser sign-in and returns to local login choices',
          continued && !(await websiteLoginOpen()) && (await R('return await b.auth.savedLogin()')) === savedBefore,
        );
      } finally {
        websiteSocket?.close();
        await R('b.openExternal = window.__googleTest.open; delete window.__googleTest; return true');
      }
    }
  }
  check(
    'back closes the login sheet',
    await pressBack(
      "!!document.querySelector('.android-login-sheet')",
      "!document.querySelector('.android-login-sheet')",
    ),
  );

  // Default: no background connection.
  await R(`
    b.prefs.set('closeToTray', false);
    const beforeConnect = c.source.beforeConnect;
    let resume;
    const gate = new Promise((resolve) => { resume = resolve; });
    window.__finishResumeConnect = () => {
      c.source.beforeConnect = beforeConnect;
      resume();
    };
    c.source.beforeConnect = async (isCurrent) => {
      window.__resumeConnectStarted = true;
      await gate;
      return beforeConnect?.(isCurrent);
    };
    return true;
  `);
  const connectionLines =
    "return c.mainWindow.messages.filter((m) => (m.type === 'ERROR' || m.type === 'STATUS') && /^(Disconnected|Connecting to|Connected as)/.test(m.message)).length";
  const linesBeforeLeaving = await R(connectionLines);
  shell('input keyevent 3');
  const rendererDisconnected = "return !c.source.isConnected() && c.layout.root.classList.contains('disconnected')";
  // Leaving is Android's onStop, which can come a few seconds after the home gesture.
  const leftDisconnected = await waitFor(() => R(rendererDisconnected), 12000);
  check('default: no background service after leaving the app', !serviceRunning());
  check('default: leaving the app clears the renderer connection state', leftDisconnected);
  shell(`am start -n ${APP}/.MainActivity`);
  const resumeStarted = await waitFor(() => R('return window.__resumeConnectStarted === true'), 10000);
  check(
    'default: stays disconnected while a new connection is being prepared',
    resumeStarted && (await R(rendererDisconnected)),
  );
  await R('window.__finishResumeConnect(); return true');
  check('default: reconnects when you come back', await waitFor(() => R('return c.source.isConnected()'), 30000));
  await wait(3000); // NAMES, which would bring "Connected as ..."
  const linesAfterReturn = await R(connectionLines);
  check(
    'default: leaving and coming back adds no Disconnected/Connecting/Connected lines',
    linesAfterReturn === linesBeforeLeaving,
    {
      linesBeforeLeaving,
      linesAfterReturn,
    },
  );

  // Stay connected: background service while away.
  await R(
    "b.prefs.set('closeToTray', true); b.prefs.set('notifyMentions', true); b.prefs.set('notifyWhispers', true); return true",
  );
  shell('input keyevent 3');
  check('stay connected: background service runs while away', await waitFor(() => serviceRunning(), 8000));

  // Notifications while away (and the tagged-only filter). The page counts as away once
  // Android has hidden it, a moment after the service starts.
  check('the page knows it is in the background', await waitFor(() => R('return c.isAway()'), 10000));
  // Notifications while away (and the tagged-only filter).
  // Record what the chat asks the bridge to show (for diagnosing failures).
  await R(
    'window.__notifyCalls = []; const show = b.notify; b.notify = (n) => { window.__notifyCalls.push([n.kind, n.title, n.tagged]); return show(n); }; return true',
  );
  // Coming back reconnected for real, and the server's `ME null` (guest) reset the simulated
  // login; simulate it again right before injecting (nothing reconnects while away).
  await R(
    "c.setUser({ nick: 'AndroidTester', roles: ['USER'], features: [], createdDate: '2020-01-01T00:00:00Z' }); c.applySettings(false); return true",
  );
  await inject(`MSG ${user('PingerA', { data: 'AndroidTester ping' })}`);
  await inject(`PRIVMSG ${user('WhispererA', { data: 'psst', messageid: 701 })}`);
  check(
    'notifications for a mention and a whisper while away',
    await waitFor(() => {
      const t = notificationTitles();
      return t.includes('PingerA mentioned you') && t.includes('WhispererA whispered');
    }, 8000),
    notificationTitles(),
  );
  // A reconnect while away (the server's `ME null`) can reset the simulated login: set it again.
  await R(
    "c.setUser({ nick: 'AndroidTester', roles: ['USER'], features: [], createdDate: '2020-01-01T00:00:00Z' }); c.applySettings(false); b.prefs.set('notifyMentionsTaggedOnly', true); c.taggedNicks.set('friendb', 'green'); return true",
  );
  await inject(`MSG ${user('StrangerB', { data: 'AndroidTester hi' })}`);
  await inject(`MSG ${user('FriendB', { data: 'AndroidTester hi' })}`);
  await waitFor(() => notificationTitles().includes('FriendB mentioned you'), 15000);
  const titles = notificationTitles();
  const calls = await R('return window.__notifyCalls');
  check(
    'tagged-only: only tagged people notify',
    titles.includes('FriendB mentioned you') && !titles.includes('StrangerB mentioned you'),
    { titles, calls, prefs: await R('return await b.prefs.get()') },
  );

  // Long in the background: the scrollback stays bounded (even if you had scrolled up),
  // a notified mention keeps its context, and tapping its notification shows that line.
  const awayAttempts = await R('return c.source.attempts');
  // The mentions above are kept too (by design); let them go so this one decides.
  await R(
    "c.mainWindow.releaseKept(); c.mainWindow.wasPinned = false; b.prefs.set('notifyMentionsTaggedOnly', false); return true",
  );
  await R(`const t = Date.now() + 1000;
    for (let i = 0; i < 1000; i += 1) {
      const nick = i === 100 ? 'FloodPinger' : 'Flood' + (i % 7);
      const data = i === 100 ? 'AndroidTester look here' : 'background line ' + i;
      c.source.dispatchRaw('MSG ' + JSON.stringify({ nick, roles: ['USER'], features: [], createdDate: '2020-01-01T00:00:00Z', timestamp: t + i, data }));
    }
    return true`);
  // Hidden pages run timers late: allow for Chromium's background throttling.
  const trimmed = await waitFor(
    () => R("return !c.mainWindow.messages.some((m) => m.message === 'background line 0')"),
    70000,
  );
  const flood = await R(`const msgs = c.mainWindow.messages;
    return { count: msgs.length, mention: msgs.findIndex((m) => m.message === 'AndroidTester look here'), ref: msgs.find((m) => m.message === 'AndroidTester look here')?.md5 }`);
  check(
    'away: the scrollback is trimmed but keeps a notified mention and the lines before it',
    trimmed && flood.count < 1000 && flood.mention >= 30,
    flood,
  );
  check(
    'away: the mention notified',
    await waitFor(() => notificationTitles().includes('FloodPinger mentioned you'), 8000),
  );
  shell(`am start -n ${APP}/.MainActivity --es dggr.notification.kind mention --es dggr.notification.ref ${flood.ref}`);
  await waitFor(() => resumed(), 10000);
  check(
    'tapping a mention notification shows that line',
    await waitFor(
      () =>
        R(
          "return /look here/.test(document.querySelector('.msg-revealed')?.textContent ?? '') && !c.mainWindow.wasPinned",
        ),
      8000,
    ),
  );
  await R("b.prefs.set('notifyMentionsTaggedOnly', true); return true"); // as the tagged-only check left it
  check('no reconnects while in the background', (await R('return c.source.attempts')) === awayAttempts, {
    before: awayAttempts,
    after: await R('return c.source.attempts'),
  });

  // Back after a long time without a notification tap: the latest messages, not where you left off.
  shell('input keyevent 3');
  await waitFor(() => R('return c.isAway()'), 10000);
  await R('c.mainWindow.wasPinned = false; c.awaySince = Date.now() - 5 * 60_000; return true');
  shell(`am start -n ${APP}/.MainActivity`);
  await waitFor(() => resumed(), 10000);
  check(
    'back after a long time: shows the latest messages',
    await waitFor(() => R('return c.mainWindow.wasPinned && c.mainWindow.pinned'), 5000),
  );

  // No network: no retries until it's back, then one connect.
  shell('svc wifi disable');
  shell('svc data disable');
  const offline = await waitFor(() => R('return !c.source.isOnline()'), 15000);
  await waitFor(() => R('return !c.source.isConnected()'), 60000);
  const offlineAttempts = await R('return c.source.attempts');
  await wait(20000);
  const offlineAfter = await R('return c.source.attempts');
  shell('svc wifi enable');
  shell('svc data enable');
  const back = await waitFor(() => R('return c.source.isOnline() && c.source.isConnected()'), 45000);
  const onlineAttempts = await R('return c.source.attempts');
  check('offline: the app knows and stops retrying', offline && offlineAfter === offlineAttempts, {
    offline,
    offlineAttempts,
    offlineAfter,
  });
  check('network back: reconnects right away, once', back && onlineAttempts - offlineAfter <= 2, {
    back,
    offlineAfter,
    onlineAttempts,
  });

  // Wi-Fi to mobile data: the socket on the old network is replaced at once,
  // instead of looking connected until a ping fails.
  await waitFor(() => R('return c.source.isConnected()'), 30000);
  // Mobile data must be back up (after the offline check) for there to be a network to switch to.
  // Wi-Fi must be connected again too, or there's nothing to switch away from.
  const dataUp = await waitFor(
    () =>
      /mDataConnectionState=2/.test(shell('dumpsys telephony.registry')) &&
      /Wifi is connected to/.test(shell('cmd wifi status')),
    45000,
  );
  await waitFor(() => R('return c.source.isConnected()'), 30000);
  await wait(3000); // let Wi-Fi become the default network and its event settle
  const beforeSwitch = await R('return c.source.attempts');
  shell('svc wifi disable');
  const switched = await waitFor(
    () => R(`return c.source.isConnected() && c.source.attempts > ${beforeSwitch}`),
    20000,
  );
  shell('svc wifi enable');
  check('switching networks: reconnects on the new network', switched, {
    dataUp,
    online: await R('return c.source.isOnline()'),
    beforeSwitch,
    after: await R('return c.source.attempts'),
  });
  await waitFor(() => R('return c.source.isConnected()'), 45000);

  // With the chat open, nothing notifies (even when the page itself thinks it lacks focus).
  shell(`am start -n ${APP}/.MainActivity`);
  await waitFor(() => resumed(), 10000);
  await wait(1000);
  await R(
    "b.notify({ kind: 'whisper', title: 'OpenChatWhisperer whispered', body: 'hi', nick: 'OpenChatWhisperer' }); return true",
  );
  await wait(2500);
  check('no notifications while the chat is open', !notificationTitles().includes('OpenChatWhisperer whispered'));

  // A pinned message: its PINNED label stays clear of the message under it.
  await inject(`PIN ${user('PinModA', { roles: ['MODERATOR'], uuid: 'pin-a', data: 'pinned on a phone' })}`);
  await wait(400);
  const pin = await R(
    "const l = document.querySelector('#chat-pinned-message .pinned-label').getBoundingClientRect(); const u = document.querySelector('#chat-pinned-message .msg-chat .user').getBoundingClientRect(); return { labelBottom: Math.round(l.bottom), nameTop: Math.round(u.top) }",
  );
  check('the pinned label doesn’t overlap the pinned message', pin.labelBottom <= pin.nameTop, pin);

  // Regression: leaving and coming back quickly (screen off/on) used to crash the app
  // (ForegroundServiceDidNotStartInTimeException).
  shell(`am start -n ${APP}/.MainActivity`);
  await wait(1500);
  const before = shell(`pidof ${APP}`);
  for (let i = 0; i < 12; i += 1) {
    shell('input keyevent 223'); // sleep
    await wait(150 + (i % 3) * 100);
    shell('input keyevent 224'); // wake
    shell('wm dismiss-keyguard');
    await wait(200);
  }
  shell(`am start -n ${APP}/.MainActivity`);
  await wait(12000); // past Android's foreground-service deadline
  const after = shell(`pidof ${APP}`);
  const crashes = adb('logcat', '-b', 'crash', '-d')
    .split('\n')
    .filter((l) => l.includes(APP));
  check('no crash when the screen turns off and on quickly', before === after && crashes.length === 0, {
    before,
    after,
    crashes: crashes.slice(0, 3),
  });

  // Android reclaims the web view's renderer (low memory, long in the background).
  // DGGr must rebuild the page in the same process instead of crashing.
  shell('logcat -b crash -c');
  await R("b.prefs.set('closeToTray', false); return true");
  const rendererPid = shell(`pidof ${APP}`);
  crashRenderer();
  const firstCrashAt = Date.now();
  await wait(2000);
  await reattach();
  check(
    'renderer gone on screen: the page is rebuilt and reconnects',
    shell(`pidof ${APP}`) === rendererPid && (await waitFor(() => R('return !!c && c.source.isConnected()'), 45000)),
  );
  shell('input keyevent 3');
  await waitFor(() => R("return c.layout.root.classList.contains('disconnected')"), 12000);
  // Two deaths within 10 s count as a crash loop and close the app (MainActivity).
  await wait(Math.max(0, firstCrashAt + 12000 - Date.now()));
  crashRenderer();
  await wait(2000);
  await reattach();
  const rebuiltAway = await waitFor(() => R("return !!c && c['awaySince'] !== null"), 20000);
  await wait(3000);
  check(
    'renderer gone in the background: rebuilt, knows it is away, stays disconnected',
    rebuiltAway && !(await R('return c.source.isConnected()')) && !resumed(),
    {
      rebuiltAway,
    },
  );
  shell(`am start -n ${APP}/.MainActivity`);
  check(
    'renderer gone in the background: reconnects on return, without a crash',
    (await waitFor(() => R('return c.source.isConnected()'), 45000)) &&
      shell(`pidof ${APP}`) === rendererPid &&
      !adb('logcat', '-b', 'crash', '-d').includes(APP),
  );
  await R("b.prefs.set('closeToTray', true); return true"); // as the restart check expects

  // Tapping a whisper notification when Android had closed the app opens that conversation.
  shell(`am force-stop ${APP}`);
  shell(`am start -n ${APP}/.MainActivity --es dggr.notification.kind whisper --es dggr.notification.nick Main`);
  await connectPage();
  check(
    'a notification tap that starts the app opens the whisper',
    await waitFor(() => R("return c.getActiveWindow() !== c.mainWindow && c.getActiveWindow().name === 'main'"), 20000),
  );
  check(
    'Back returns to public chat from the whisper named Main',
    await pressBack(
      "c.getActiveWindow().name === 'main' && c.getActiveWindow() !== c.mainWindow",
      'c.getActiveWindow() === c.mainWindow',
    ),
  );
  // Later, the page is rebuilt (or Android restores DGGr): that old tap must not open the whisper again.
  crashRenderer();
  await wait(2000);
  await reattach();
  await wait(3000); // the launch notification would be taken right after the chat starts
  check(
    'a restored app does not reopen the whisper from the notification that started it',
    await R("return c.getActiveWindow() === c.mainWindow && !c.windows.has('main')"),
    await R('return c.getActiveWindow().name'),
  );

  const fonts = await R(`const before = c.str('fontscale');
    const size = (v) => { c.set('fontscale', v, false); return parseFloat(getComputedStyle(document.body).fontSize); };
    const s = Object.fromEntries(['auto', 'none', 'small', 'medium', 'large'].map((v) => [v, size(v)]));
    c.set('fontscale', before, false);
    return s;`);
  check(
    'font sizes: Small < Normal (= Auto) < Medium < Large',
    fonts.none === fonts.auto && fonts.small < fonts.none && fonts.none < fonts.medium && fonts.medium < fonts.large,
    fonts,
  );

  // The bottom toolbar must end above Android's navigation bar (3-button or gesture).
  const bars = await R(
    "const v = (n) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(n)) || 0; const r = document.getElementById('chat-tools-wrap').getBoundingClientRect(); return { inset: v('--safe-area-inset-bottom'), toolsBottom: Math.round(r.bottom), height: window.innerHeight }",
  );
  check(
    'the toolbar sits above the navigation bar',
    bars.inset > 0 && bars.toolsBottom <= bars.height - bars.inset + 1,
    bars,
  );

  // New-version notices: GitHub through the native HTTP allowlist, the pop-up, back closes it.
  // The screen-off test above can leave the keyguard in front of the running WebView.
  shell('input keyevent 224');
  shell('wm dismiss-keyguard');
  await waitFor(async () => resumed() && (await R('return document.hasFocus()')), 10000);
  // A GitHub rate-limit reply also proves reachability. The fixtures below exercise release content.
  const live =
    await R(`const res = await c.policies.github.run(() => b.http({ url: 'https://api.github.com/repos/Rod-Amaral/DGGr/releases/latest', headers: { Accept: 'application/vnd.github+json' } }), (r) => r);
    if (!res) return { coolingDown: c.policies.github.retryAt() > Date.now() };
    let body = {}; try { body = JSON.parse(res.body) ?? {}; } catch {}
    const rateLimited = [403, 429].includes(res.status) &&
      /^https:\\/\\/docs\\.github\\.com\\/rest\\//.test(body.documentation_url) && /rate limit/i.test(body.message);
    return { ok: res.ok, status: res.status, tag: body.tag_name, rateLimited }`);
  check(
    'updates: GitHub’s latest release is reachable through the native plugin',
    live.coolingDown || (live.ok && /^v\d+\.\d+\.\d+$/.test(live.tag)) || live.rateLimited,
    live,
  );
  // Drive the actual resume and Settings hooks, substituting only the GitHub response.
  await R(`const http = b.http;
    const realGate = c.updates.github;
    c.updates.github = new realGate.constructor((req) => b.http(req), 'dggr.fixture.release-rate-limit');
    window.__releaseTest = { tag: 'v99.0.0', requests: 0, restore: () => { b.http = http; c.updates.github = realGate; } };
    b.http = async (req) => {
      if (req.url !== 'https://api.github.com/repos/Rod-Amaral/DGGr/releases/latest') return http(req);
      window.__releaseTest.requests++;
      return { ok: true, status: 200, contentType: 'application/json', body: JSON.stringify({
        tag_name: window.__releaseTest.tag, body: '### Summary\\n\\n- Test feature\\n- Bug fixes',
      }) };
    };`);
  shell('input keyevent 3');
  await waitFor(() => R('return (await b.appInfo()).visible === false'), 5000);
  check(
    'updates: discovery in the background leaves the notice unread',
    await R(`
    await c.updates.check();
    return !(await b.appInfo()).visible && !c.updates.dialogOpen && (await b.prefs.get()).releaseNotified !== 'v99.0.0';
  `),
  );
  shell(`am start -n ${APP}/.MainActivity`);
  await waitFor(() => R("return !!document.querySelector('.update-dialog')"), 10000);
  const popup = await R(
    "const d = document.querySelector('.update-dialog'); return d ? { title: d.querySelector('h3').textContent, items: d.querySelectorAll('li').length } : null",
  );
  check(
    'updates: returning to the app shows the pending release',
    popup?.title === 'DGGr 99.0.0 is out' && popup.items === 2,
    popup,
  );
  await pageShot('update-popup');
  check(
    'updates: the Android installer rejects the installed version before opening a system screen',
    await R(`const result = await b.installRelease('v' + (await b.appInfo()).version);
      return !result.ok && /newer/.test(result.message);`),
  );
  await R(`const install = b.installRelease; const test = window.__releaseTest;
    test.installs = []; test.restoreInstall = () => { b.installRelease = install; };
    b.installRelease = async (tag) => {
      test.installs.push(tag); return { ok: true, message: 'Test installer opened' };
    };
    document.querySelector('.update-dialog [data-action=install-release]').click();`);
  check(
    'updates: the notification hands the release to Android and displays its response',
    await waitFor(
      () =>
        R(`return window.__releaseTest.installs.join() === 'v99.0.0' &&
      document.querySelector('.update-dialog .update-install-status').textContent === 'Test installer opened';`),
      4000,
    ),
  );
  const closed = await pressBack(
    "c.updates.dialogOpen && !document.querySelector('.android-login-sheet')",
    '!c.updates.dialogOpen',
  );
  check('updates: back closes the pop-up and keeps the app open', closed);
  check('updates: the pop-up is remembered', (await R('return (await b.prefs.get()).releaseNotified')) === 'v99.0.0');
  // Leaving and coming back right after a lookup doesn't ask GitHub again (rate limit, shared mobile IPs).
  const beforeReturn = await R('return window.__releaseTest.requests');
  shell('input keyevent 3');
  await waitFor(() => R('return (await b.appInfo()).visible === false'), 8000);
  shell(`am start -n ${APP}/.MainActivity`);
  await waitFor(() => resumed(), 10000);
  await wait(2000);
  const afterReturn = await R('return window.__releaseTest.requests');
  check('updates: coming straight back doesn’t look up GitHub again', afterReturn === beforeReturn, {
    beforeReturn,
    afterReturn,
  });
  const beforeSettings = await R(`const count = window.__releaseTest.requests;
    c.menus.get('settings').show(); return count;`);
  const checkedSettings = await waitFor(() => R(`return window.__releaseTest.requests > ${beforeSettings}`), 5000);
  check(
    'Settings opens the bundled DGGr and Google library license texts',
    await checkSoftwareNotices(R, waitFor, 'Google library notices / '),
  );
  check(
    'updates: Settings checks again and keeps the banner without repeating the pop-up',
    checkedSettings &&
      (await R(
        "return !c.updates.dialogOpen && !!document.querySelector('[data-menu=settings] .update-banner:not([hidden])')",
      )),
  );
  await R(`c.menus.get('settings').hide();
    window.__releaseTest.tag = 'v99.0.1'; c.menus.get('settings').show();`);
  check(
    'updates: Settings announces a newly published release',
    await waitFor(
      () => R("return document.querySelector('.update-dialog h3')?.textContent === 'DGGr 99.0.1 is out'"),
      5000,
    ),
  );
  await R(`c.updates.closeDialog(); c.menus.get('settings').hide();
    c.menus.get('settings').show();
    document.querySelector('.update-banner [data-action=install-release]').click();`);
  check(
    'updates: Settings hands the newer release to the Android installer',
    await waitFor(
      () =>
        R(`return window.__releaseTest.installs.join() === 'v99.0.0,v99.0.1' &&
      document.querySelector('.update-banner .update-install-status').textContent === 'Test installer opened';`),
      4000,
    ),
  );
  await R(`c.menus.get('settings').hide(); window.__releaseTest.restoreInstall();
    window.__releaseTest.restore(); delete window.__releaseTest;`);

  // Skins: built-ins, Matrix, and a user's own skin stored by the native side.
  pid = await connectPage();
  await waitFor(() => R('return c.skins.isLoaded'), 10000);
  check(
    'skins: Default (with the DGGr emote) and Matrix are built in',
    await R(
      "const ids = c.skins.all.map((s) => s.id); return ids.includes('default') && ids.includes('matrix') && c.emotes.get('DGGr')?.provider === 'skin'",
    ),
  );
  await R("c.menus.get('skins').show(); return true");
  check(
    'skins: the picker includes all twelve new accent skins',
    await R(`const expected = ${JSON.stringify(Object.keys(chatGptSkins))};
      return expected.every((id) => !!document.querySelector('[data-menu=skins] .skin-card[data-skin="' + id + '"]'));`),
  );
  await wait(500);
  await pageShot('skins-default');
  for (const id of ['paper-mint', 'blue-hour', 'plum-ink']) {
    const applied = await R(`const id = ${JSON.stringify(id)};
      document.querySelector('.skin-card[data-skin="' + id + '"]').click();
      return c.skins.active.id === id && getComputedStyle(document.documentElement)
        .getPropertyValue('--accent').trim() === c.skins.get(id).colors.accent;`);
    check(`skins: selecting ${id} applies its accent`, applied);
  }
  for (const id of ['mist-blue', 'cobalt-night']) {
    const scheme = chatGptSkins[id];
    const applied = await R(`const id = ${JSON.stringify(id)};
      document.querySelector('[data-menu=skins] .skin-card[data-skin="' + id + '"]').click();
      const style = getComputedStyle(document.documentElement);
      const skin = c.skins.active;
      return skin.id === id && style.colorScheme === ${JSON.stringify(scheme)} &&
        ['bg', 'accent'].every((key) => style.getPropertyValue('--' + key).trim() === skin.colors[key]);`);
    check(`skins: selecting ${id} applies its ${scheme} palette`, applied);
  }
  await R("document.querySelector('[data-menu=skins] .skin-card[data-skin=matrix]').click(); return true");
  await wait(1200);
  const matrix = await R(
    "return { bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), rain: !!document.querySelector('#skin-bg canvas.skin-rain') }",
  );
  check('skins: Matrix turns the chat black with digital rain', matrix.bg === '#000000' && matrix.rain, matrix);
  await pageShot('skins-matrix-menu');
  await R("c.menus.get('skins').hide(); return true");
  await wait(1500);
  await pageShot('skins-matrix-chat');
  check(
    'skins: a failed write does not select or list a copy of Matrix',
    await R(`
      const originalSave = b.skins.save;
      b.skins.save = async () => false;
      const count = c.skins.all.length;
      try {
        const result = await c.skins.update((s) => { s.colors.accent = '#234567'; });
        return !result.ok && c.skins.all.length === count && c.skins.active.id === 'matrix' &&
          (await b.prefs.get()).skin === 'matrix' &&
          getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#00ff41';
      } finally {
        b.skins.save = originalSave;
      }
    `),
  );
  const mySkin = await R("await c.skins.update((s) => { s.colors.accent = '#123456'; }); return c.skins.active.id");
  const stored = await R(
    `return (await b.skins.list()).map((t) => JSON.parse(t)).some((s) => s.id === ${JSON.stringify(mySkin)} && s.colors.accent === '#123456')`,
  );
  check('skins: editing Matrix makes a copy, stored on the phone', /^skin-/.test(mySkin) && stored, mySkin);
  await R(`c.menus.get('skins').show();
    document.querySelector('[data-menu=skins] [data-section=background]').click();
    const picker = b.skins.pickImage;
    try {
      b.skins.pickImage = async () => ({ name: 'two-frames.apng', dataUrl: ${JSON.stringify(animations.png)} });
      document.querySelector('[data-name=bg-kind] [data-value=image]').click();
    } finally {
      b.skins.pickImage = picker;
    }`);
  check(
    'skins: the background picker stores both APNG frames',
    await waitFor(
      () =>
        R(`return (await b.skins.list()).map((text) => JSON.parse(text))
      .some((skin) => skin.id === c.skins.active.id && skin.background.image === ${JSON.stringify(animations.png)})`),
      5000,
    ),
  );
  await R("c.menus.get('skins').hide(); return true");

  // Exercise pasting with a local stand-in at the upload boundary. No file leaves the device.
  const LOGO = readFileSync(
    join(ROOT, 'android', 'app', 'src', 'main', 'res', 'mipmap-mdpi', 'ic_launcher.png'),
  ).toString('base64');
  const PASTE = (kind) => `const dt = new DataTransfer();
    ${kind === 'image' ? "const png = Uint8Array.from(atob('" + LOGO + "'), (ch) => ch.charCodeAt(0)); dt.items.add(new File([png], 'clipboard photo (1).png', { type: 'image/png' }));" : "dt.setData('text/plain', 'just text');"}
    const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    c.input.el.dispatchEvent(e);
    return e.defaultPrevented;`;
  check(
    'paste upload: Settings has the switch, off by default',
    await R(
      "const i = document.querySelector('[data-menu=settings] input[name=app-pasteUpload]'); return !!i && !i.checked && (await b.prefs.get()).pasteUpload === false",
    ),
  );
  // Intercept the last JS-to-native boundary before any paste. The real Android bridge still
  // validates the selected host, sanitizes the filename, reads the reply, and displays its guidance.
  await R(`
    const cap = window.Capacitor;
    const original = cap.nativePromise;
    if (typeof original !== 'function') throw new Error('Android native upload fixture unavailable');
    window.__pasteCalls = 0;
    window.__restorePasteFixture = () => { cap.nativePromise = original; delete window.__pasteCalls; };
    cap.nativePromise = function(plugin, method, options) {
      if (plugin !== 'DggNative' || (method !== 'uploadFile' && method !== 'uploadBytes'))
        return original.call(this, plugin, method, options);
      window.__pasteCalls++;
      const matches = method === 'uploadBytes' && options.host === 'litterbox' && options.time === '1h' &&
        options.name === 'clipboard_photo_1_.png' && options.type === 'image/png' && options.data === '${LOGO}';
      return Promise.resolve({ status: matches ? 200 : 422, body: matches ? 'https://litter.catbox.moe/fixture.png' : '' });
    };
    return true;
  `);
  check('paste upload: off, a pasted image pastes as usual', (await R(PASTE('image'))) === false);
  await R(
    "b.prefs.set('pasteUpload', true); b.prefs.setUploadHost('litterbox'); b.prefs.setLitterboxExpiry('1h'); return true",
  );
  await waitFor(() => R("return c.uploadHostLabel?.startsWith('Litterbox')"), 3000);
  check('paste upload: on, pasted text still pastes as usual', (await R(PASTE('text'))) === false);
  await R("c.input.setValue('pasted: '); return true");
  // Keyboards (Gboard's clipboard, GIFs, stickers) only offer images to a field that says it
  // takes them: with the setting on, the message box must tell the keyboard image/* and video/*.
  const imeTypes = async () => {
    await R('c.input.el.blur(); c.input.el.focus(); return true');
    await new Promise((r) => setTimeout(r, 1500));
    return (
      shell('dumpsys input_method | grep contentMimeTypes || true').match(/contentMimeTypes=\[[^\]]*\]/g) ?? []
    ).join(' ');
  };
  const typesOn = await waitFor(
    async () => {
      const found = await imeTypes();
      return found.includes('image/*') && found.includes('video/*') ? found : false;
    },
    15000,
    500,
  );
  check(
    'paste upload: the keyboard is told the message box takes images and videos',
    !!typesOn,
    typesOn || (await imeTypes()),
  );
  check('paste upload: a pasted image reaches the local upload fixture', (await R(PASTE('image'))) === true);
  check(
    'paste upload: a filename with spaces and parentheses reaches the fixture and its link returns to the message',
    await waitFor(
      () =>
        R(
          "return window.__pasteCalls === 1 && c.input.el.value.startsWith('pasted: https://litter.catbox.moe/fixture.png')",
        ),
      5000,
    ),
    await R('return c.input.el.value'),
  );
  await R("c.input.setValue(''); b.prefs.setUploadHost('imgur'); return true");
  const imgurReady = await waitFor(
    () => R("return c.uploadHostLabel.startsWith('Imgur') && (await b.prefs.get()).uploadHost === 'imgur'"),
    3000,
  );
  check('paste upload: Android and the renderer confirm Imgur before its paste check', imgurReady);
  if (!imgurReady) throw new Error('Imgur selection did not reach both upload handlers');
  await R(PASTE('image'));
  check(
    'paste upload: with Imgur chosen, Android says to pick kappalol.com or Litterbox',
    await waitFor(
      () =>
        R(
          "return window.__pasteCalls === 1 && document.body.textContent.includes('Pasting to upload works with kappalol.com and Litterbox')",
        ),
      3000,
    ),
  );
  await R('window.__restorePasteFixture(); delete window.__restorePasteFixture; return true');

  // Settings survive a restart (AGENTS.md rule 12).
  await R(
    "b.prefs.setUploadHost('litterbox'); b.prefs.setLitterboxExpiry('24h'); b.prefs.set('emotesAsText', true); b.prefs.set('pasteUpload', true); return true",
  );
  check(
    'pressing Enter saves a custom highlight immediately in web and native storage',
    await R(`
      const field = document.querySelector('[data-menu=settings] textarea[name=customhighlight]');
      field.value = 'android highlight before restart';
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      const saved = (text) => new Map(JSON.parse(text || '[]')).get('customhighlight')?.[0] === field.value;
      if (!saved(localStorage.getItem('chat.settings'))) return false;
      const native = await window.Capacitor.Plugins.DggNative.storageGetAll();
      return saved(native.items['chat.settings']);
    `),
  );
  check(
    'both published policies and their notice are saved before force-stop',
    await policyTests.preparePolicyRestart(R),
  );
  // Reproduce a force-stop after native storage recorded a deletion but before
  // the WebView flushed that same deletion. Reload with the stale WebView value.
  await R(`
    const key = 'chat.settings.pending';
    const native = window.Capacitor.Plugins.DggNative;
    localStorage.setItem(key, JSON.stringify({ user: -1, token: 'already-acknowledged' }));
    await native.storageRemove({ key });
    window.__storageRestartMarker = true;
    setTimeout(() => location.reload(), 100);
  `);
  check(
    'an acknowledged settings upload stays cleared when the WebView has an old copy',
    await waitFor(
      () =>
        R(`const key = 'chat.settings.pending';
          if (!c || window.__storageRestartMarker) return false;
          const native = await window.Capacitor.Plugins.DggNative.storageGetAll();
          return localStorage.getItem(key) === null && native.removed.includes(key) && !(key in native.items);`),
      15000,
    ),
  );
  shell(`am force-stop ${APP}`);
  pid = await launch();
  const prefs = await R('return await b.prefs.get()');
  check('both policies survive force-stop without another request or notice', await policyTests.verifyPolicyRestart(R));
  check(
    'custom highlight survives an immediate app restart',
    await R("return c.list('customhighlight').includes('android highlight before restart')"),
  );
  check(
    'app settings survive a restart',
    prefs.uploadHost === 'litterbox' &&
      prefs.litterboxExpiry === '24h' &&
      prefs.closeToTray === true &&
      prefs.notifyMentionsTaggedOnly === true &&
      prefs.emotesAsText === true &&
      prefs.pasteUpload === true &&
      prefs.releaseNotified === 'v99.0.1',
    prefs,
  );
  check(
    'emotes as text applies after a restart',
    await waitFor(() => R("return document.getElementById('app').classList.contains('emotes-as-text')"), 10000),
  );
  // Leave the test device showing emotes as images again.
  await R("b.prefs.set('emotesAsText', false); return true");

  // "Stay connected" is on and notifications were refused: starting the app must
  // not ask again (only turning the option on does).
  shell(`am force-stop ${APP}`);
  shell(`pm revoke ${APP} android.permission.POST_NOTIFICATIONS`);
  pid = await launch();
  await wait(3000);
  const focus = shell('dumpsys window | grep -m1 mCurrentFocus');
  check(
    'a start with notifications refused shows no permission dialog',
    !/permissioncontroller|GrantPermissions/i.test(focus),
    focus,
  );
  if (/permissioncontroller|GrantPermissions/i.test(focus)) shell('input keyevent 4');
  shell(`pm grant ${APP} android.permission.POST_NOTIFICATIONS`);

  // The message being written survives Android closing the app while you're away,
  // and is stored only while away (PRIVACY.md).
  const draftText = 'half-written message before Android closed DGGr';
  const storedDraft = 'return (await Capacitor.Plugins.DggNative.draftGet()).text';
  await R(`c.input.setValue(${JSON.stringify(draftText)}); return true`);
  shell('input keyevent 3');
  const draftSaved = await waitFor(async () => (await R(storedDraft)) === draftText, 10000);
  shell(`am force-stop ${APP}`);
  pid = await launch();
  const draftBack = await waitFor(() => R(`return c.input.el.value === ${JSON.stringify(draftText)}`), 10000);
  check('an unsent message comes back after Android closed the app', draftSaved && draftBack, {
    draftSaved,
    draftBack,
  });
  check(
    'the stored copy is deleted once the app is back',
    await waitFor(async () => (await R(storedDraft)) === '', 5000),
  );
  await R("c.input.setValue(''); return true");
  shell('input keyevent 3');
  await waitFor(() => R('return (await b.appInfo()).visible === false'), 8000);
  await wait(1000);
  const blankStored = await R(storedDraft);
  shell(`am force-stop ${APP}`);
  pid = await launch();
  check(
    'an empty input stores nothing and restores nothing',
    blankStored === '' && (await R("return c.input.el.value === ''")),
    {
      blankStored,
    },
  );
  await waitFor(() => R('return c.skins.isLoaded'), 10000);
  const skinAfter = await R(
    "return { id: c.skins.active.id, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() }",
  );
  check(
    'skins: the skin in use and its changes survive a restart',
    skinAfter.id === mySkin && skinAfter.accent === '#123456',
    skinAfter,
  );
  check(
    'skins: the animated background survives a restart',
    await R(`return c.skins.active.background.kind === 'image' &&
    c.skins.active.background.image === ${JSON.stringify(animations.png)}`),
  );
  check(
    'skins: a failed delete keeps the selected skin on the phone',
    await R(`
      const id = ${JSON.stringify(mySkin)};
      const remove = b.skins.remove;
      b.skins.remove = async () => false;
      try {
        return !(await c.skins.remove(id)) && c.skins.active.id === id && (await b.prefs.get()).skin === id &&
          (await b.skins.list()).some((text) => JSON.parse(text).id === id);
      } finally {
        b.skins.remove = remove;
      }
    `),
  );
  const removed = await R(`return await c.skins.remove(${JSON.stringify(mySkin)})`);
  check(
    'skins: deleting a skin removes it from the phone',
    removed &&
      (await R(
        `return c.skins.active.id === 'default' && !(await b.skins.list()).some((t) => t.includes(${JSON.stringify(mySkin)}))`,
      )),
  );

  const restartSkin = 'sea-glass';
  await R(`c.menus.get('settings').show();
    const select = document.querySelector('[data-menu=settings] select[name=app-skin]');
    select.value = ${JSON.stringify(restartSkin)};
    select.dispatchEvent(new Event('change'));`);
  check(
    'skins: the built-in accent skin is selected and saved before force-stop',
    await waitFor(
      () =>
        R(`return c.skins.active.id === ${JSON.stringify(restartSkin)} &&
        (await b.prefs.get()).skin === c.skins.active.id;`),
      5000,
    ),
  );
  shell(`am force-stop ${APP}`);
  await launch();
  check(
    'skins: the selected accent skin and its palette survive a restart',
    await waitFor(
      () =>
        R(`const skin = c.skins.active;
        const style = getComputedStyle(document.documentElement);
        return c.skins.isLoaded && skin.id === ${JSON.stringify(restartSkin)} &&
          (await b.prefs.get()).skin === skin.id && style.colorScheme === 'light' &&
          style.getPropertyValue('--accent').trim() === skin.colors.accent;`),
      10000,
    ),
  );
  // Leave the test device on the Default skin.
  await R("c.skins.activate('default'); return true");
}

let crashed = false;
try {
  await main();
} catch (err) {
  crashed = true;
  console.error('ANDROID SELFTEST CRASHED:', err.message);
} finally {
  ws?.close();
  if (serial) {
    try {
      adb('forward', '--remove', `tcp:${CDP_PORT}`);
    } catch {
      /* ignore */
    }
  }
  if (startedEmulator && serial) {
    try {
      adb('emu', 'kill');
    } catch {
      /* ignore */
    }
  }
}
console.log(`${passed}/${passed + failed} Android checks passed.`);
process.exit(crashed || failed ? 1 : 0);
