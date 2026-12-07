'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { BrowserWindow, session } = require('electron');

const ID = '20'; // The public example in X's createTweet documentation.
const WIDGET = 'https://platform.twitter.com/widgets.js';
const FRAME = 'https://platform.twitter.com/test-embed';
const LINK = 'https://example.com/from-x';
const widget = `window.twttr = {ready(f) { f({widgets: { async createTweet(id, post, options) {
  const iframe = document.createElement('iframe'); iframe.src = '${FRAME}';
  post.dataset.id = id; post.dataset.dnt = String(options.dnt); post.append(iframe); return iframe;
}}}); }};`;

async function waitFor(fn, timeout = 7000) {
  const until = Date.now() + timeout;
  do {
    if (await fn()) return true;
    await delay(50);
  } while (Date.now() < until);
  return false;
}

module.exports = async function testXEmbed(ctx, check, live = false) {
  const ses = session.fromPartition('x-embed', { cache: false });
  const main = ctx.getMainWindow();
  const chat = main.webContents;
  const seen = [];
  const officialResponses = new Set();
  const recordGuestConsole = (_event, contents) => {
    if (!live || contents.session !== ses) return;
    contents.on('console-message', (event) => {
      if (
        event.level === 'error' ||
        /content.security.policy|refused to|mixed content|failed to|blocked|origin/i.test(event.message)
      ) {
        console.log(
          'Official widget diagnostic:',
          event.message
            .replace(/https?:\/\/[^\s'"]+/g, (raw) => {
              try {
                const u = new URL(raw);
                return u.origin + u.pathname;
              } catch {
                return '';
              }
            })
            .slice(0, 350),
        );
      }
    });
  };
  if (live) {
    ctx.app.on('web-contents-created', recordGuestConsole);
    ses.webRequest.onErrorOccurred((event) => {
      if (event.url.startsWith('https:')) officialResponses.add(new URL(event.url).hostname + ' ' + event.error);
    });
    ses.webRequest.onCompleted((event) => {
      if (event.url.startsWith('https:'))
        officialResponses.add(new URL(event.url).hostname + new URL(event.url).pathname + ' ' + event.statusCode);
    });
  } else {
    ses.protocol.handle('https', (request) => {
      seen.push(request.url);
      if (request.url === WIDGET) return new Response(widget, { headers: { 'Content-Type': 'text/javascript' } });
      if (request.url === FRAME)
        return new Response(`<a href="${LINK}" target="_blank">Post link</a>`, {
          headers: { 'Content-Type': 'text/html' },
        });
      return new Response(null, { status: 404 });
    });
  }
  const oldOpen = ctx.hooks.openExternal;
  const opened = [];
  ctx.hooks.openExternal = (url) => opened.push(url);
  let win, stranger;
  try {
    assert(await waitFor(() => chat.executeJavaScript('!!window.dggDesktop'), 15000));
    const findWindow = () => BrowserWindow.getAllWindows().find((w) => w.webContents.session === ses);
    const invoke = (id) => chat.executeJavaScript('window.dggDesktop.openXPost(' + JSON.stringify(id) + ')');
    if (!live) {
      check(
        'X: an invalid post ID creates no guest window',
        !(await invoke('1/2')) && !(await invoke('1'.repeat(21))) && !findWindow(),
      );
      // An unrelated window with the same test preload can invoke the real channel but must be denied.
      stranger = new BrowserWindow({
        show: false,
        webPreferences: {
          preload: path.join(__dirname, '../dist-app/preload.js'),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      await stranger.loadURL('about:blank');
      check(
        'X: a non-chat sender cannot open the embed',
        !(await stranger.webContents.executeJavaScript('window.dggDesktop.openXPost("12")')) && !findWindow(),
      );
      stranger.destroy();
    }
    assert(await waitFor(() => chat.executeJavaScript('!!window.__dggChat'), 15000));
    const consent = await chat.executeJavaScript(`(() => {
      const link = document.createElement('a');
      link.className = 'externallink'; link.href = 'https://x.com/jack/status/${ID}';
      window.__dggChat.layout.outputFrame.append(link);
      link.click(); link.remove();
      return !!document.querySelector('.x-post-consent[open]');
    })()`);
    assert(consent && !findWindow() && !seen.length);
    await chat.executeJavaScript("document.querySelector('[name=load-x-post]').click()");
    assert(await waitFor(findWindow));
    win = findWindow();
    assert(win);
    const wc = win.webContents;
    const run = (js) => wc.executeJavaScript(js);
    const ready = await waitFor(
      () =>
        run(
          "document.querySelector('#status')?.hidden || /couldn.t be displayed/i.test(document.querySelector('#status')?.textContent ?? '')",
        ),
      25000,
    );
    const rendered = await run("document.querySelector('#status')?.hidden === true");
    if (live) {
      const feedback = await run("document.getElementById('status')?.textContent");
      console.log(
        'Official X guest smoke:',
        JSON.stringify({
          ready,
          rendered,
          feedback,
          frameSizes: await run(
            "[...document.querySelectorAll('iframe')].map(f => ({ host: new URL(f.src || 'about:blank').host, width: f.offsetWidth, height: f.offsetHeight }))",
          ),
          responses: [...officialResponses],
          frames: wc.mainFrame.frames.map((f) => new URL(f.url).hostname),
        }),
      );
      assert(ready);
      assert.equal(await run("document.getElementById('open').href"), 'https://x.com/i/status/' + ID);
      return;
    }
    check(
      'X: accepted post runs the two packaged assets and provider widget in a separate, nonpersistent session',
      rendered &&
        wc.getURL() === 'http://dggr-x-embed.localhost/x-embed.html#' + ID &&
        !ses.isPersistent() &&
        ses !== ctx.dggSession() &&
        ses !== chat.session &&
        (await run(
          `document.getElementById('post').dataset.id === '${ID}' && document.getElementById('post').dataset.dnt === 'true' && !window.dggDesktop && typeof require === 'undefined' && typeof process === 'undefined'`,
        )),
    );
    const frame = wc.mainFrame.frames.find((f) => f.url === FRAME);
    check(
      'X: the provider frame has no app bridge, and the chat has no X scripts or frames',
      !!frame &&
        (await frame.executeJavaScript("!window.dggDesktop && typeof require === 'undefined'")) &&
        (await chat.executeJavaScript(
          "![...document.querySelectorAll('script[src], iframe[src]')].some(el => /twitter\\.com|twimg\\.com|\\/\\/x\\.com/.test(el.src))",
        )),
    );
    assert(frame);
    // Bypass the outer document's CSP in this controlled provider frame to exercise the native session restriction.
    const probes = ['https://unrelated.invalid/', 'https://x.com.invalid/', 'https://platform.twitter.com:444/'];
    await frame.executeJavaScript(
      'Promise.all(' + JSON.stringify(probes) + '.map(u => fetch(u).catch(() => null))).then(() => true)',
    );
    check(
      'X: unrelated origins and nondefault ports never reach the provider transport',
      seen.includes(WIDGET) && seen.includes(FRAME) && !probes.some((u) => seen.includes(u)),
    );
    const home = wc.getURL();
    await run("window.open('https://example.com/unrequested'); location.assign('app://chat/index.html')");
    await delay(150);
    await run("location.assign('https://x.com/unrequested')");
    await delay(150);
    check(
      'X: scripted popups and top-level navigations cannot leave the wrapper or launch the browser',
      opened.length === 0 && wc.getURL() === home && !seen.includes('https://x.com/unrequested'),
    );
    // A native mouse click exercises Chromium's link target, trusted input and the real popup handler.
    const point = await run(
      "const r = document.getElementById('open').getBoundingClientRect(); ({x: Math.round(r.x + 10), y: Math.round(r.y + r.height / 2)})",
    );
    win.show();
    win.focus();
    wc.focus();
    wc.sendInputEvent({ type: 'mouseMove', ...point });
    await delay(300);
    wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...point });
    wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...point });
    check(
      'X: a clicked HTTPS link opens the system browser and leaves the wrapper in place',
      (await waitFor(() => opened.includes('https://x.com/i/status/' + ID))) && wc.getURL() === home,
    );
    const iframePoint = await run(
      "const b = document.querySelector('#post iframe').getBoundingClientRect(); ({x: Math.round(b.x + 18), y: Math.round(b.y + 17)})",
    );
    // Input dispatched by Chromium is routed into cross-process iframes, as physical mouse input is.
    wc.debugger.attach();
    try {
      await wc.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...iframePoint });
      await delay(300);
      await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        button: 'left',
        clickCount: 1,
        ...iframePoint,
      });
      await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        button: 'left',
        clickCount: 1,
        ...iframePoint,
      });
    } finally {
      wc.debugger.detach();
    }
    check(
      'X: a clicked link inside the provider frame opens its HTTPS destination in the system browser',
      (await waitFor(() => opened.includes(LINK))) && wc.getURL() === home,
    );
    wc.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
    await run("document.getElementById('open').focus()");
    assert(await run("document.activeElement?.id === 'open'"));
    await delay(150);
    const beforeEnter = opened.length;
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    check(
      'X: pressing Enter on the focused fallback link opens it in the browser',
      (await waitFor(() => opened.length > beforeEnter)) && opened.at(-1) === 'https://x.com/i/status/' + ID,
    );
    const fx = await chat.executeJavaScript("window.dggDesktop.http({url:'https://api.fxtwitter.com/status/1'})");
    check(
      'X: the renderer HTTP proxy refuses the removed FxTwitter endpoint',
      fx.status === 0 && fx.body === 'blocked',
    );
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    if (stranger && !stranger.isDestroyed()) stranger.destroy();
    if (live) {
      ctx.app.off('web-contents-created', recordGuestConsole);
      ses.webRequest.onErrorOccurred(null);
      ses.webRequest.onCompleted(null);
    } else ses.protocol.unhandle('https');
    ctx.hooks.openExternal = oldOpen;
  }
};
