'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { safeStorage, session } = require('electron');

const VIDEO = 'TestStream1';
const GOOGLE_KEY = 'selftest-not-a-real-key';

// The whole external-chat session is local for this guest process, including requests triggered at restart.
// Capture only the path and checks on the fake header. Unexpected calls never fall through to the network.
function serveExternalChats() {
  const google = [];
  session.fromPartition('external-chats').protocol.handle('https', (request) => {
    const url = new URL(request.url);
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.hostname === 'api.kick.com' && url.pathname === '/public/v1/public-key')
      return json({ data: { public_key: '-----BEGIN PUBLIC KEY-----\nfixture\n-----END PUBLIC KEY-----' } });
    if (url.hostname === 'id.kick.com' && url.pathname === '/oauth/token')
      return json({ error: 'invalid_client' }, 401);
    google.push({
      host: url.hostname,
      path: url.pathname,
      method: request.method,
      fakeKeyHeader: request.headers.get('x-goog-api-key') === GOOGLE_KEY,
      keyInUrl: url.searchParams.has('key') || url.href.includes(GOOGLE_KEY),
    });
    if (url.origin === 'https://www.googleapis.com' && url.pathname === '/youtube/v3/videos') {
      if (url.searchParams.get('id') === VIDEO)
        return json({ items: [{ id: VIDEO, liveStreamingDetails: { activeLiveChatId: 'fixture-chat' } }] });
      return json({ error: { errors: [{ reason: 'keyInvalid' }] } }, 400);
    }
    if (url.origin === 'https://www.googleapis.com' && url.pathname === '/youtube/v3/liveChat/messages')
      return json({
        nextPageToken: 'next',
        pollingIntervalMillis: 60000,
        items: [
          {
            id: 'from-api',
            snippet: { type: 'textMessageEvent', displayMessage: 'from the local chat API' },
            authorDetails: { displayName: 'FixtureViewer' },
          },
        ],
      });
    return json({ error: 'unexpected fixture request' }, 403);
  });
  return google;
}

async function checkReleaseIpc(R, check, opened, google) {
  const browsersBefore = opened.length;
  const result = await R(`const bridge = window.dggDesktop;
    const before = (await bridge.prefs.get()).externalChats;
    bridge.prefs.setExternalChats({ ...before, sendTarget: 'youtube',
      youtube: { ...before.youtube, show: true, send: true, stream: '${VIDEO}' } });
    const api = bridge.externalChats;
    const keys = await Promise.all(['youtubeApiKey','youtubeClientId','youtubeClientSecret']
      .map(field => api.setKey(field, 'selftest-rejected-value')));
    const actions = [await api.signIn('youtube'), await api.send('youtube', 'local probe'), await api.moderate('youtube', '/ban FixtureViewer')];
    const signedOut = await api.signOut('youtube');
    const prefs = await bridge.prefs.get();
    return { keysRejected: keys.every(ok => ok === false), actionsRejected: actions.every(result => result?.ok === false),
      signedOut, noKeys: !prefs.externalKeysSaved.some(k => k.startsWith('youtube')),
      unchanged: JSON.stringify(before.youtube) === JSON.stringify(prefs.externalChats.youtube) && before.sendTarget === prefs.externalChats.sendTarget,
      absentFromStatus: !(await api.status()).some(status => status.source === 'youtube') };`);
  check(
    'released build rejects YouTube key, settings, auth, send and moderation IPC without contacting a provider',
    result.keysRejected &&
      result.actionsRejected &&
      result.signedOut === false &&
      result.noKeys &&
      result.unchanged &&
      result.absentFromStatus &&
      opened.length === browsersBefore &&
      google.length === 0,
    result,
  );
}

// Model an upgrade by adding encrypted legacy fields to the runner’s throwaway profile between app processes.
// An unusable Kick client ID alone is enough to check its encrypted bytes survive both rounds of local cleanup.
function keyFile(app) {
  const dir = app.getPath('userData');
  if (!process.env.DGG_SELFTEST_PROFILE || path.resolve(dir) !== path.resolve(process.env.DGG_SELFTEST_PROFILE))
    throw new Error('Legacy credential fixture requires the disposable selftest profile');
  return path.join(dir, 'external-keys.json');
}

async function seedLegacy(app, tokenOnly) {
  const file = keyFile(app);
  const fields = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!fields.kickClientId || Object.keys(fields).some((k) => k.startsWith('youtube')))
    throw new Error('Expected only the existing Kick credentials before the upgrade fixture');
  const encrypt = async (value) => (await safeStorage.encryptStringAsync(value)).toString('base64');
  if (!tokenOnly) {
    for (const field of ['youtubeApiKey', 'youtubeClientId', 'youtubeClientSecret'])
      fields[field] = await encrypt(GOOGLE_KEY);
  }
  fields.youtubeTokens = await encrypt(
    JSON.stringify({
      access: 'fixture-access',
      refresh: 'fixture-refresh',
      expires: Date.now() + 3600000,
      account: 'Fixture Account',
    }),
  );
  fs.writeFileSync(file, JSON.stringify(fields));
}

async function checkLegacyRemoval(R, app, check, waitFor, google, tokenOnly) {
  const file = keyFile(app);
  const before = JSON.parse(fs.readFileSync(file, 'utf8'));
  await R("c.menus.get('settings').show();");
  await waitFor(
    () => R("return !!document.querySelector('[data-menu=settings] [name=app-remove-youtube-credentials]');"),
    3000,
  );
  const opened = await R(`
    const settings = document.querySelector('[data-menu=settings]');
    const button = settings.querySelector('[name=app-remove-youtube-credentials]');
    const controls = settings.querySelector('.other-chat[data-source=youtube]');
    const prefs = await c.bridge.prefs.get();
    return { powerUser: prefs.externalChats.powerUser, removable: !!button && button.getClientRects().length > 0, controls: !!controls,
      tokenKnown: prefs.externalAccounts?.youtube === '', keys: prefs.externalKeysSaved.filter(k => k.startsWith('youtube')).length };`);
  check(
    'upgrade offers local YouTube credential removal with ' +
      (tokenOnly ? 'only a saved sign-in' : 'saved keys and a sign-in'),
    opened.removable &&
      opened.powerUser === !tokenOnly &&
      !opened.controls &&
      opened.tokenKnown &&
      opened.keys === (tokenOnly ? 0 : 3),
    opened,
  );
  await R(`document.querySelector('[data-menu=settings] [name=app-remove-youtube-credentials]')?.click();`);
  const cleared = await waitFor(
    () =>
      R(`const p = await c.bridge.prefs.get();
    return !('youtube' in (p.externalAccounts ?? {})) && !p.externalKeysSaved.some(k => k.startsWith('youtube')) &&
      p.externalKeysSaved.includes('kickClientId') &&
      !document.querySelector('[data-menu=settings] [name=app-remove-youtube-credentials]')?.getClientRects().length;`),
    3000,
  );
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  check(
    'local removal erases YouTube keys and sign-in on disk, preserves Kick, and makes no Google requests',
    cleared &&
      !!before.youtubeTokens &&
      !!before.kickClientId &&
      before.kickClientId === after.kickClientId &&
      Object.keys(after).every((k) => !k.startsWith('youtube')) &&
      google.length === 0,
  );
  await R("c.menus.get('settings').hide();");
}

module.exports = { VIDEO, serveExternalChats, checkReleaseIpc, seedLegacy, checkLegacyRemoval };
