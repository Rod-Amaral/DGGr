'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { BrowserWindow, Menu } = require('electron');

const HOST = 'https://litterbox.catbox.moe';
const API_PATH = '/resources/internals/api.php';
const PAGE = `<!doctype html><input type="file" multiple>
<input type="hidden" name="time" value="1h">
<button id="1h">1 hour</button><button id="12h">12 hours</button>
<button id="24h">24 hours</button><button id="72h">3 days</button>
<script>
  const input = document.querySelector('input');
  function uploadFile(file) {
    fetch('${API_PATH}?name=' + encodeURIComponent(file.name), { method: 'POST', body: file })
      .then(response => {
        if (response.ok) return;
        const retry = document.createElement('button');
        retry.id = 'retry';
        retry.textContent = 'Retry';
        retry.onclick = () => { retry.remove(); uploadFile(file); };
        document.body.append(retry);
      }).catch(() => {});
  }
  for (const button of document.querySelectorAll('button')) {
    button.addEventListener('click', () => document.querySelector('[name="time"]').value = button.id);
  }
  input.addEventListener('change', () => {
    for (const file of input.files) uploadFile(file);
  });
</script>`;
const logo = fs.readFileSync(
  path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res', 'mipmap-mdpi', 'ic_launcher.png'),
);

function deferred() {
  let release;
  const promise = new Promise((resolve) => (release = resolve));
  return { promise, release };
}

const link = (name) => `https://litter.catbox.moe/${name.replaceAll('-', '')}`;

async function waitFor(condition, timeout = 5000) {
  const deadline = Date.now() + timeout;
  do {
    if (await condition()) return true;
    await delay(50);
  } while (Date.now() < deadline);
  return false;
}

async function rendererReady(win) {
  return waitFor(async () => {
    try {
      return await win.webContents.executeJavaScript('!!window.__dggChat');
    } catch {
      return false;
    }
  }, 10000);
}

const inChat = (win, code) => win.webContents.executeJavaScript(`(() => { const c = window.__dggChat; ${code} })()`);
const draft = (win) => inChat(win, 'return c.input.el.value');

function fileEvent(name, kind, ...moreNames) {
  const isPaste = kind === 'paste';
  return `{
    const data = new DataTransfer();
    const bytes = Uint8Array.from(atob('${logo.toString('base64')}'), ch => ch.charCodeAt(0));
    for (const name of ${JSON.stringify([name, ...moreNames])}) data.items.add(new File([bytes], name, { type: 'image/png' }));
    const event = ${isPaste ? "new ClipboardEvent('paste', { clipboardData: data" : "new DragEvent('drop', { dataTransfer: data"}, bubbles: true, cancelable: true });
    ${isPaste ? 'c.input.el' : 'document.body'}.dispatchEvent(event);
    if (!event.defaultPrevented) throw new Error('The chat did not handle the file');
  }`;
}

module.exports = async function testUploadOverlap({ app, hooks, getMainWindow, openNewWindow, uploadSession }) {
  const main = getMainWindow();
  const session = uploadSession();
  const folder = path.join(app.getPath('userData'), 'pasted-uploads');
  const copyCount = () => (fs.existsSync(folder) ? fs.readdirSync(folder).length : 0);
  const pages = deferred();
  const same = ['same-drop.png', 'same-paste.png'];
  const across = ['main-paste.png', 'extra-drop.png'];
  const partial = ['good.png', 'retry.png'];
  const closed = 'closed-origin.png';
  const replies = new Map([...same, ...across, ...partial, closed].map((name) => [name, deferred()]));
  const requests = new Map();
  const completedReplies = new Map();
  const opened = [];
  hooks.openExternal = (url) => opened.push(url);
  let uploadWindowsCreated = 0;
  let failed = false;
  const check = (title, ok, detail) => {
    if (!ok) failed = true;
    console.log(`${ok ? 'PASS' : 'FAIL'}  [upload-overlap] ${title}`, ...(detail === undefined ? [] : [detail]));
  };

  // Intercept the upload session only. The real upload window, CDP and IPC still run.
  session.protocol.handle('https', async (request) => {
    const url = new URL(request.url);
    if (url.origin === HOST && url.pathname === '/' && request.method === 'GET') {
      await pages.promise;
      return new Response(PAGE, { headers: { 'Content-Type': 'text/html' } });
    }
    const name = url.searchParams.get('name');
    const reply = replies.get(name);
    if (url.origin === HOST && url.pathname === API_PATH && request.method === 'POST' && reply) {
      const bytes = Buffer.from(await request.arrayBuffer());
      if (!bytes.equals(logo)) return new Response('Unexpected file contents', { status: 422 });
      requests.set(name, (requests.get(name) ?? 0) + 1);
      await reply.promise;
      if (name === partial[1] && requests.get(name) === 1) return new Response('Try again', { status: 503 });
      const body = link(name);
      completedReplies.set(name, body);
      return new Response(body, { headers: { 'Content-Type': 'text/plain' } });
    }
    return new Response(null, { status: 404 });
  });

  // Chromium evicts synthetic HTTPS response bodies from the inspector cache.
  // Supply only completed fixture bodies by the real Chromium request ID.
  const keepFixtureBodies = (_event, wc) => {
    if (wc.session !== session) return;
    uploadWindowsCreated++;
    const requestNames = new Map();
    const sendCommand = wc.debugger.sendCommand.bind(wc.debugger);
    wc.debugger.on('message', (_event, method, params) => {
      if (method !== 'Network.requestWillBeSent' || params.request.method !== 'POST') return;
      const url = new URL(params.request.url);
      if (url.origin === HOST && url.pathname === API_PATH)
        requestNames.set(params.requestId, url.searchParams.get('name'));
    });
    wc.debugger.sendCommand = (method, ...args) => {
      if (method === 'Network.getResponseBody') {
        const body = completedReplies.get(requestNames.get(args[0]?.requestId));
        if (body !== undefined) return Promise.resolve({ body, base64Encoded: false });
      }
      return sendCommand(method, ...args);
    };
  };
  app.on('web-contents-created', keepFixtureBodies);

  try {
    if (!(await rendererReady(main))) throw new Error('Main chat did not start');
    await inChat(
      main,
      "window.dggDesktop.prefs.setUploadHost('imgur'); window.dggDesktop.prefs.set('pasteUpload', true);",
    );
    if (!(await waitFor(() => inChat(main, "return c.pasteUploadOn && c.uploadHostLabel.startsWith('Imgur')"))))
      throw new Error('Imgur preference did not reach the main chat');
    await inChat(main, "c.input.setValue('keep this draft')");
    const imgurNotes = () =>
      inChat(
        main,
        "return c.mainWindow.messages.filter(m => m.type === 'INFO' && /imgur/i.test(m.message) && /browser/i.test(m.message)).length",
      );
    let noticeCount = await imgurNotes();
    const hasNewNotice = async () => {
      const previous = noticeCount;
      return waitFor(async () => (noticeCount = await imgurNotes()) > previous);
    };
    await inChat(main, "document.querySelector('[data-tool=upload]').click()");
    check(
      'the Imgur upload button opens the system browser and explains how to use the link',
      (await hasNewNotice()) && opened.length === 1 && opened[0] === 'https://imgur.com/upload',
    );
    const menuUpload = Menu.getApplicationMenu()
      ?.items.find((item) => item.label === (process.platform === 'darwin' ? 'Account' : 'File'))
      ?.submenu.items.find((item) => item.label === 'Upload a File…');
    menuUpload?.click(menuUpload, main);
    check(
      'the native upload menu also opens Imgur in the system browser and gives instructions',
      (await hasNewNotice()) && opened.length === 2 && opened[1] === 'https://imgur.com/upload',
    );
    for (const kind of ['paste', 'drop']) {
      await inChat(main, fileEvent('imgur.png', kind));
      check(`Imgur explains the browser workflow on ${kind}`, await hasNewNotice());
    }
    check(
      'Imgur leaves the draft intact and creates no upload window or file copy on paste or drop',
      opened.length === 2 &&
        uploadWindowsCreated === 0 &&
        copyCount() === 0 &&
        (await draft(main)) === 'keep this draft',
    );

    await inChat(main, "c.input.setValue(''); window.dggDesktop.prefs.setUploadHost('litterbox')");
    if (!(await waitFor(() => inChat(main, "return c.pasteUploadOn && c.uploadHostLabel.startsWith('Litterbox')"))))
      throw new Error('Upload preferences did not reach the main chat');

    // Both IPC requests arrive while the simulated site is still opening.
    await inChat(main, `${fileEvent(same[0], 'drop')}${fileEvent(same[1], 'paste')}`);
    check('both rapid batches reached the main process', await waitFor(() => copyCount() === 2));
    pages.release();
    check(
      'both rapid batches uploaded their own file exactly once',
      await waitFor(() => same.every((name) => requests.get(name) === 1)),
      Object.fromEntries(requests),
    );
    for (const name of same) replies.get(name).release();
    check(
      'both rapid batches returned their links to the same draft',
      await waitFor(async () => {
        const value = await draft(main);
        return same.every((name) => value.split(link(name)).length === 2);
      }),
      await draft(main),
    );
    check('both rapid batches released their temporary copies', await waitFor(() => copyCount() === 0));

    await inChat(main, `c.input.setValue(''); ${fileEvent(partial[0], 'drop', partial[1])}`);
    check('both files reached the simulated host', await waitFor(() => partial.every((name) => requests.has(name))));
    for (const name of partial) replies.get(name).release();
    check(
      'the successful file reached the draft',
      await waitFor(async () => (await draft(main)).trim() === link(partial[0])),
    );
    const partialWindow = BrowserWindow.getAllWindows().find((win) => win.webContents.session === session);
    check(
      'a partial upload leaves the host’s retry button visible',
      partialWindow?.isVisible() &&
        (await partialWindow.webContents.executeJavaScript("!!document.querySelector('#retry')")),
    );
    if (partialWindow) await partialWindow.webContents.executeJavaScript("document.querySelector('#retry')?.click()");
    check(
      'retry delivers the remaining link once and releases the batch',
      await waitFor(async () => {
        const value = (await draft(main)).trim();
        return value === partial.map(link).join(' ') && copyCount() === 0;
      }),
    );

    const extra = openNewWindow();
    if (!extra || !(await rendererReady(extra))) throw new Error('Extra chat did not start');
    if (!(await waitFor(() => inChat(extra, 'return c.pasteUploadOn'))))
      throw new Error('Upload preferences did not reach the extra chat');
    await inChat(main, `c.input.setValue('main: '); ${fileEvent(across[0], 'paste')}`);
    check('the main chat upload started', await waitFor(() => requests.get(across[0]) === 1));
    await inChat(extra, `c.input.setValue('extra: '); ${fileEvent(across[1], 'drop')}`);
    check(
      'the extra chat upload started while the main chat upload was pending',
      await waitFor(() => requests.get(across[1]) === 1),
    );

    replies.get(across[1]).release();
    check(
      'the extra chat gets its link while the main chat upload is still pending',
      await waitFor(async () => (await draft(extra)).trim() === `extra: ${link(across[1])}`),
    );
    replies.get(across[0]).release();
    check(
      'out-of-order responses land only in their originating chat drafts',
      await waitFor(async () => {
        return (
          (await draft(main)).trim() === `main: ${link(across[0])}` &&
          (await draft(extra)).trim() === `extra: ${link(across[1])}`
        );
      }),
      { main: await draft(main), extra: await draft(extra) },
    );
    check('both chat windows’ batches released their temporary copies', await waitFor(() => copyCount() === 0));

    await inChat(main, "c.input.setValue('unrelated draft')");
    await inChat(extra, fileEvent(closed, 'paste'));
    check('the upload in the extra chat started before it closed', await waitFor(() => requests.get(closed) === 1));
    extra.close();
    check(
      'closing the originating chat cancels its pending upload and releases the copy',
      await waitFor(() => extra.isDestroyed() && copyCount() === 0),
    );
    replies.get(closed).release();
    await waitFor(() => copyCount() === 0);
    check('a closed chat’s upload never changes another chat’s draft', (await draft(main)) === 'unrelated draft');
    return !failed;
  } finally {
    pages.release();
    for (const reply of replies.values()) reply.release();
    for (const win of BrowserWindow.getAllWindows()) if (win.webContents.session === session) win.destroy();
    app.removeListener('web-contents-created', keepFixtureBodies);
    session.protocol.unhandle('https');
  }
};
