'use strict';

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

/** Serve every HTTPS request in the upload session locally, including unrecognized requests. */
module.exports = function installUploadFixture(app, session, { pageReady, upload, onWindow }) {
  const completedReplies = new Map();
  session.protocol.handle('https', async (request) => {
    const url = new URL(request.url);
    if (url.origin === 'https://femboy.beauty' && request.method === 'GET') {
      return new Response('<!doctype html><input id="file-input" type="file">', {
        headers: { 'Content-Type': 'text/html' },
      });
    }
    if (url.origin === HOST && url.pathname === '/' && request.method === 'GET') {
      await pageReady;
      return new Response(PAGE, { headers: { 'Content-Type': 'text/html' } });
    }
    const name = url.searchParams.get('name');
    if (url.origin === HOST && url.pathname === API_PATH && request.method === 'POST' && name) {
      const result = await upload(name, request);
      if (typeof result !== 'string') return result;
      completedReplies.set(name, result);
      return new Response(result, { headers: { 'Content-Type': 'text/plain' } });
    }
    return new Response(null, { status: 404 });
  });
  // Chromium evicts synthetic HTTPS response bodies from the inspector cache.
  // Supply only completed fixture bodies by the real Chromium request ID.
  const keepFixtureBodies = (_event, wc) => {
    if (wc.session !== session) return;
    onWindow?.();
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

  return () => {
    app.removeListener('web-contents-created', keepFixtureBodies);
    session.protocol.unhandle('https');
  };
};
