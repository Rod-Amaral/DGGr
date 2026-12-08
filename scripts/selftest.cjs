'use strict';

// End-to-end checks of the real app against live destiny.gg (guest session).
// Server events marked "simulated" are injected locally with
// source.dispatchRaw(); nothing is sent to destiny.gg except guest reads.

const fs = require('node:fs');
const path = require('node:path');
const { dialog } = require('electron');
const youtubeBuild = require('./test-youtube-build.cjs');
const animations = require('../test/fixtures/animated-backgrounds.json');
const chatGptSkins = require('../test/fixtures/chatgpt-skins.json');
const { preparePolicyRestart, verifyPolicyRestart } = require('./test-policy-updates.cjs');

const LATEST_RELEASE_API = 'https://api.github.com/repos/Rod-Amaral/DGGr/releases/latest';
const RESTART_SKIN = 'sea-glass';

// Exercise the real check, parsing, preferences and UI. Only the latest-release
// HTTP response is simulated. The live proxy check still uses window.dggDesktop.
function serveRelease(R, tag, summary = []) {
  const body = JSON.stringify({ tag_name: tag, body: ['### Summary', ...summary.map((s) => `- ${s}`)].join('\n') });
  const response = { ok: true, status: 200, contentType: 'application/json', body };
  return R(`c.updates.github = new c.policies.github.constructor((req) => c.bridge.http(req), 'dggr.fixture.release-rate-limit');
    c.bridge = { ...c.bridge, http: async (req) => req.url === ${JSON.stringify(LATEST_RELEASE_API)}
    ? ${JSON.stringify(response)} : window.dggDesktop.http(req) };`);
}

module.exports = function selftest(ctx) {
  const {
    app,
    hooks,
    getMainWindow,
    getLoginWindow,
    openLoginWindow,
    openCookieLogin,
    getCookieWindow,
    dggSession,
    loginFlow,
    background,
    settings,
    kickWebhookPort,
    getUploadWindow,
    uploadSession,
    deliverUploadLinks,
  } = ctx;
  const outDir = process.env.DGG_SELFTEST_OUT || path.join(app.getPath('temp'), 'dgg-selftest');
  fs.mkdirSync(outDir, { recursive: true });
  const phase = process.env.DGG_SELFTEST_PHASE || 'full';
  if (phase === 'x-embed' || phase === 'x-embed-live') {
    let failures = 0;
    require('./test-x-embed.cjs')(
      ctx,
      (name, ok) => {
        if (!ok) failures++;
        console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
      },
      phase === 'x-embed-live',
    )
      .then(() => app.exit(failures ? 1 : 0))
      .catch((error) => {
        console.error(error);
        app.exit(2);
      });
    return;
  }
  if (phase === 'upload-overlap') {
    require('./test-upload-overlap.cjs')(ctx)
      .then((passed) => app.exit(passed ? 0 : 1))
      .catch((err) => {
        console.error('UPLOAD OVERLAP SELFTEST CRASHED', err);
        app.exit(2);
      });
    return;
  }
  const apiFixtures = require('./test-external-chat-apis.cjs')();
  const { googleCalls } = apiFixtures;
  const { youtubeChatCompiled } = ctx;
  if (typeof youtubeChatCompiled !== 'boolean') throw new Error('Missing compiled YouTube test flag');
  if (phase !== 'full') return restartPhase(ctx, phase, googleCalls);

  let finishFirstUpload;
  const firstUpload = new Promise((resolve) => {
    finishFirstUpload = resolve;
  });
  require('./fixture-upload-session.cjs')(app, uploadSession(), {
    upload: async () => {
      await firstUpload;
      return 'https://litter.catbox.moe/fixture.png';
    },
  });

  const opened = [];
  hooks.openExternal = async (url) => {
    opened.push(url);
  };
  // Capture desktop notifications instead of showing real ones.
  const notes = [];
  background().notifier = (options, onClick) => notes.push({ ...options, onClick });

  const results = [];
  const check = (name, ok, info) => {
    results.push({ name, ok: !!ok, info });
    const detail = info === undefined ? '' : `  ->  ${JSON.stringify(info).slice(0, 220)}`;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail}`);
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, timeout = 20000, step = 200) => {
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
  };
  const shot = async (wc, name) => {
    try {
      const img = await wc.capturePage();
      fs.writeFileSync(path.join(outDir, `${name}.png`), img.toPNG());
    } catch (err) {
      console.log(`(screenshot ${name} failed: ${err.message})`);
    }
  };

  const consoleErrors = [];
  getMainWindow().webContents.on('console-message', (event) => {
    const level = event.level ?? '';
    if (level === 'error' || level === 'warning') {
      consoleErrors.push(`${level}: ${event.message}`);
      console.log(`[renderer ${level}] ${event.message}`);
    }
  });

  (async () => {
    await require('./test-tar-asar.cjs')(ctx, check);
    const win = getMainWindow();
    const wc = win.webContents;
    const R = (code) =>
      wc.executeJavaScript(
        `(async () => { const c = window.__dggChat; try { ${code} } catch (e) { throw new Error(String(e && e.stack || e)); } })()`,
      );
    const lastLines = (n = 6) =>
      R(
        `return c.mainWindow.messages.slice(-${n}).map(m => m.type + ':' + (m.el?.textContent ?? '').replace(/\\s+/g,' ').trim());`,
      );
    const sim = (frame) => R(`c.source.dispatchRaw(${JSON.stringify(frame)}); return true;`);

    await waitFor(() => wc.executeJavaScript('!!window.__dggChat'), 20000);
    await serveRelease(R, 'v0.0.0');
    await require('./test-x-embed.cjs')(ctx, check);
    check('renderer booted from app://', wc.getURL().startsWith('app://chat/'), wc.getURL());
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
    check(
      'startup falls back to valid desktop window settings',
      settings().zoomFactor === 1 && wc.getZoomFactor() === 1 && settings().closeToTray === true,
    );
    if (background().tray) {
      const showed = await waitFor(() => win.isVisible(), 7000, 50);
      const previousHint = settings().trayHintShown;
      settings().trayHintShown = true; // The regular tray check below covers the hint.
      win.close();
      settings().trayHintShown = previousHint;
      const hid = !win.isVisible();
      await wait(5200);
      check('closing to the tray during startup keeps the window hidden', showed && hid && !win.isVisible());
      win.show();
    }

    // --- connection ---------------------------------------------------------
    const connected = await waitFor(
      () => R('return c.source.isConnected() && c.mainWindow.messages.length > 20'),
      45000,
    );
    check(
      'connected to wss://chat.destiny.gg and got HISTORY',
      connected,
      await R('return c.mainWindow.messages.length'),
    );
    await waitFor(
      () => R("return c.mainWindow.messages.some(m => m.type === 'STATUS' && /^Connected as/.test(m.message))"),
      15000,
    );
    const status = await R("return c.mainWindow.messages.filter(m => m.type === 'STATUS').map(m => m.message)");
    check(
      'NAMES status line as guest',
      status.some((s) => /^Connected as Guest\. Serving \d+ connections and \d+ users\.$/.test(s)),
      status,
    );
    check(
      'guest without a saved login: no "login expired" warning',
      (await R('return await window.dggDesktop.auth.savedLogin()')) === null &&
        !(await R('return c.mainWindow.messages.some(m => /saved .*login/.test(m.message))')) &&
        (await R("return document.getElementById('chat-login-screen').hidden")),
    );
    check(
      'config scraped from /embed/chat',
      await R("return c.config.cdn.startsWith('https://') && c.config.cacheKey.length > 3"),
      await R('return c.config'),
    );

    const inputMessage = 'Native pointer report fixture';
    const point = await R(`c.source.dispatchRaw('MSG ' + JSON.stringify({
      nick: 'PointerFixture', data: ${JSON.stringify(inputMessage)}, timestamp: Date.now()
    }));
    const row = c.mainWindow.messages.find(m => m.message === ${JSON.stringify(inputMessage)}).el;
    const text = row.querySelector('.text');
    text.scrollIntoView({ block: 'center' });
    const bounds = text.getBoundingClientRect();
    const x = Math.round(bounds.left + 5), y = Math.round(bounds.top + bounds.height / 2);
    return text.contains(document.elementFromPoint(x, y)) ? { x, y } : null;`);
    if (point) {
      win.focus();
      wc.focus();
      wc.sendInputEvent({ type: 'mouseDown', button: 'right', clickCount: 1, ...point });
      wc.sendInputEvent({ type: 'mouseUp', button: 'right', clickCount: 1, ...point });
    }
    check(
      'a native Chromium right-click opens Report on the public chat line',
      !!point &&
        (await waitFor(
          () =>
            R(`const menu = c.menus.get('message-actions');
        return menu.visible && menu.body.textContent.includes('Report to destiny.gg…');`),
          3000,
        )),
    );
    const toolbarPoint = await R(`const r = document.querySelector('[data-tool=settings]').getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };`);
    wc.sendInputEvent({ type: 'mouseMove', ...toolbarPoint });
    await R(`c.menus.get('message-actions').hide();
      const line = c.mainWindow.messages.find(m => m.message === ${JSON.stringify(inputMessage)});
      if (line) c.mainWindow.removeMessage(line);
      c.mainWindow.scrollBottom();`);

    await require('./test-message-report.cjs')(R, check, opened);

    // --- emotes & flairs ----------------------------------------------------
    await waitFor(() => R('return c.emotes.all.length > 100 && c.flairs.list.length > 10'), 20000);
    check('emotes.json loaded', await R('return c.emotes.all.length > 100'), await R('return c.emotes.all.length'));
    check('flairs.json loaded', await R('return c.flairs.list.length > 10'), await R('return c.flairs.list.length'));
    const cssOk = await waitFor(
      () =>
        R(`const e = document.querySelector('.chat-lines .msg-user .text .emote'); if (!e) return false;
           const s = getComputedStyle(e); return s.backgroundImage.startsWith('url(') && parseFloat(s.width) > 5;`),
      20000,
    );
    check(
      'dgg emote stylesheet draws emotes in messages',
      cssOk,
      await R(
        `const e=document.querySelector('.chat-lines .emote'); return e ? [e.dataset.emote, getComputedStyle(e).width, getComputedStyle(e).backgroundImage.slice(0,60)] : null`,
      ),
    );
    const flairOk = await R(
      `const f=[...document.querySelectorAll('.chat-lines .flair')].find(x=>getComputedStyle(x).display!=='none'); return f ? getComputedStyle(f).backgroundImage.startsWith('url(') : 'no visible flair yet'`,
    );
    check('dgg flair stylesheet draws flair icons', flairOk === true || flairOk === 'no visible flair yet', flairOk);
    const undrawn = await R(
      `return [...document.querySelectorAll('.chat-lines .text .emote')].filter(e => getComputedStyle(e).backgroundImage === 'none' && !getComputedStyle(e, '::before').backgroundImage.startsWith('url(')).map(e => e.dataset.emote)`,
    );
    check('every emote in chat has its image', undrawn.length === 0, undrawn.slice(0, 10));
    check(
      'user list populated from NAMES',
      await R("return c.menus.get('users').size > 50"),
      await R("return c.menus.get('users').size"),
    );
    await shot(wc, '1-chat');

    // --- rendering of simulated server events -------------------------------
    // Go offline so live traffic can't interleave with the simulated frames;
    // the reconnect check at the end brings the connection back.
    await R('c.source.disconnect(); return true');
    await waitFor(() => R('return !c.source.isConnected()'), 5000);
    check(
      'reconnect retries missing destiny.gg emotes even with skin emotes and loaded flairs',
      await R(`
        const registry = c.emotes;
        const provider = registry.getProviders().find((p) => p.id === 'dgg');
        const official = registry.all.filter((emote) => emote.provider === 'dgg');
        const bridge = c.bridge;
        const load = provider.load;
        const getJson = c.api.getJson;
        let retries = 0;
        try {
          c.bridge = { ...bridge, clientConfig: async () => ({ ...c.config }) };
          c.api.getJson = async () => c.flairs.list;
          provider.load = async () => { throw new Error('simulated CDN error'); };
          registry.setProviderEmotes('dgg', []);
          await registry.loadAll();
          const hasFallback = registry.has('DGGr') && c.flairs.list.length > 0;
          provider.load = async () => { retries += 1; return official; };
          await c.source.beforeConnect(() => true);
          return hasFallback && retries === 1 && registry.prefixes.includes(official[0]?.prefix);
        } finally {
          provider.load = load;
          c.bridge = bridge;
          c.api.getJson = getJson;
          registry.setProviderEmotes('dgg', official);
        }
      `),
    );
    const stylesheetRetry = await R(`
      const bridge = c.bridge;
      const loadCss = c.loadCss;
      const loadAssets = c.loadEmotesAndFlairs;
      const keys = ['dgg-0', 'flairs'];
      const links = (key) => [...document.querySelectorAll('link[data-chat-css="selftest-' + key + '"]')];
      const cssUrl = (key, version) => '/styles/app.css?selftest=' + key + '-' + version;
      let metadataLoads = 0;
      try {
        const old = keys.map((key) => {
          loadCss.call(c, cssUrl(key, 'old'), 'selftest-' + key);
          const [link] = links(key);
          link.dispatchEvent(new Event('load'));
          return link;
        });
        const superseded = keys.map((key) => {
          loadCss.call(c, cssUrl(key, 'superseded'), 'selftest-' + key);
          return links(key).at(-1);
        });
        const failed = keys.map((key) => {
          loadCss.call(c, cssUrl(key, 'new'), 'selftest-' + key);
          const link = links(key).at(-1);
          link.dispatchEvent(new Event('error'));
          return link;
        });
        superseded.forEach((link) => link.dispatchEvent(new Event('load')));
        const fallback = old.every((link) => link.isConnected) &&
          [...failed, ...superseded].every((link) => !link.isConnected);
        c.bridge = { ...bridge, clientConfig: async () => ({ ...c.config }) };
        c.loadEmotesAndFlairs = async () => { metadataLoads += 1; };
        c.loadCss = (_url, key) => {
          if (keys.includes(key)) loadCss.call(c, cssUrl(key, 'new'), 'selftest-' + key);
        };
        await c.source.beforeConnect(() => true);
        const retried = keys.map((key) => links(key).find((link) => link.href.endsWith(key + '-new')));
        retried.forEach((link) => link?.dispatchEvent(new Event('load')));
        const installed = keys.every((key, i) => retried[i] && failed[i] !== retried[i] &&
          links(key).length === 1 && links(key)[0] === retried[i]);
        await c.source.beforeConnect(() => true);
        const noDuplicate = keys.every((key, i) => links(key).length === 1 && links(key)[0] === retried[i]);
        return { fallback, installed, noDuplicate, metadataLoads };
      } finally {
        c.bridge = bridge;
        c.loadCss = loadCss;
        c.loadEmotesAndFlairs = loadAssets;
        keys.forEach((key) => {
          links(key).forEach((link) => link.remove());
          c.cssLinks.delete('selftest-' + key);
        });
      }
    `);
    check(
      'reconnect retries failed emote and flair stylesheets while keeping the last working styles',
      stylesheetRetry.fallback &&
        stylesheetRetry.installed &&
        stylesheetRetry.noDuplicate &&
        stylesheetRetry.metadataLoads === 0,
      stylesheetRetry,
    );
    const emote = await R('return c.emotes.all.find(e => e.minimumSubTier === 0 && !e.patreonOnly).prefix');
    const now = Date.now();
    const user = (nick, extra = {}) => ({
      id: 900000 + nick.length,
      nick,
      roles: [],
      features: [],
      createdDate: '2020-01-01T00:00:00Z',
      watching: null,
      subscription: null,
      patreonMember: false,
      photo: 'buddy',
      ...extra,
    });
    await sim(`MSG ${JSON.stringify({ ...user('TestAlpha'), timestamp: now, data: `${emote}` })}`);
    await sim(`MSG ${JSON.stringify({ ...user('TestBravo'), timestamp: now + 1, data: `${emote}` })}`);
    await sim(`MSG ${JSON.stringify({ ...user('TestCharlie'), timestamp: now + 2, data: `${emote}` })}`);
    const combo = await R(
      `const m = c.mainWindow.lastmessage; return { type: m.type, count: m.emotecount, attr: m.el.dataset.combo, group: m.el.dataset.comboGroup }`,
    );
    check('emote combo (C-C-C-COMBO)', combo.type === 'EMOTE' && combo.count === 3 && combo.attr === '3', combo);
    await sim(
      `MSG ${JSON.stringify({ ...user('TestAlpha'), timestamp: now + 3, data: 'combo breaker >implying @TestBravo https://example.com/x NSFW' })}`,
    );
    const comboDone = await R(
      `const m = c.mainWindow.messages[c.mainWindow.messages.length - 2]; return m.el.querySelector('.chat-combo').className`,
    );
    check('combo completes when broken', /combo-complete/.test(comboDone), comboDone);
    const rendered = await R(
      `const el = c.mainWindow.lastmessage.el; return { link: el.querySelector('a.externallink')?.className, mention: el.querySelector('.chat-user')?.textContent, green: !!el.querySelector('.greentext') }`,
    );
    check(
      'links, NSFW flag and @mentions rendered',
      rendered.link === 'externallink nsfw-link' && rendered.mention === 'TestBravo' && rendered.green === false,
      rendered,
    );
    await sim(
      `MSG ${JSON.stringify({ ...user('TestSub', { features: ['flair13', 'subscriber'], subscription: { tier: 1 } }), timestamp: now + 4, data: '>be me' })}`,
    );
    const nameColor = await R(`const el = c.mainWindow.lastmessage.el.querySelector('.user');
      const want = c.flairs.get('flair13')?.color || '';
      const probe = document.createElement('span'); probe.style.color = want; document.body.append(probe);
      const wantRgb = getComputedStyle(probe).color; probe.remove();
      return { has: el.classList.contains('flair13'), got: getComputedStyle(el).color, want: wantRgb };`);
    check(
      'tier sub names use the dgg flair colour',
      nameColor.has && nameColor.got === nameColor.want && nameColor.want !== '',
      nameColor,
    );
    check(
      'greentext for subscribers',
      await R("return !!c.mainWindow.lastmessage.el.querySelector('.text > .greentext')"),
    );
    await sim(
      `MSG ${JSON.stringify({ ...user('TestSub', { features: ['flair13', 'subscriber'], subscription: { tier: 1 } }), timestamp: now + 5, data: 'second line' })}`,
    );
    check(
      'consecutive messages are continued',
      await R("return c.mainWindow.lastmessage.el.classList.contains('msg-continue')"),
    );
    await sim(
      `MUTE ${JSON.stringify({ ...user('SomeMod', { roles: ['MODERATOR'] }), timestamp: now + 6, data: 'TestSub', duration: 600 })}`,
    );
    const censored = await R(
      "return c.mainWindow.messages.filter(m => m.user?.username === 'testsub').map(m => m.el.classList.contains('censored') || m.el.style.display === 'none')",
    );
    check("MUTE censors the muted user's lines", censored.length === 2 && censored.every(Boolean), censored);
    check('MUTE command line', (await lastLines(1))[0].includes('TestSub muted by SomeMod.'), await lastLines(1));
    await sim(
      `BROADCAST ${JSON.stringify({ data: 'Test broadcast', user: { nick: 'System', id: -1 }, uuid: 'b1', timestamp: now + 7 })}`,
    );
    check('BROADCAST rendered', (await lastLines(1))[0].startsWith('BROADCAST:Test broadcast'), await lastLines(1));
    const sub = {
      user: user('Gifter', { features: ['flair1'] }),
      tier: 2,
      tierLabel: 'Tier 2',
      amount: 10,
      streak: 3,
      timestamp: now + 8,
      expirationTimestamp: now + 60000,
      uuid: 'sub-1',
      data: 'thanks PEPE',
    };
    await sim(`SUBSCRIPTION ${JSON.stringify(sub)}`);
    check('SUBSCRIPTION card', /Gifter is now a Tier 2 subscriber/.test((await lastLines(1))[0]), await lastLines(1));
    check(
      'event bar shows the sub',
      await R('return !!document.querySelector(\'#chat-event-bar [data-uuid="sub-1"]\')'),
    );
    await sim(
      `DONATION ${JSON.stringify({ user: user('Donor'), amount: 2500, timestamp: now + 9, expirationTimestamp: now + 60000, uuid: 'don-1', data: 'hello', audio: 'https://cdn.destiny.gg/tts/x.mp3' })}`,
    );
    check(
      'DONATION card with TTS button',
      await R(
        "const el = c.mainWindow.lastmessage.el; return el.classList.contains('amount-25') && !!el.querySelector('.tts-play') && /donated \\$25\\.00/.test(el.textContent)",
      ),
    );
    await R(`document.querySelector('#chat-event-bar [data-uuid="don-1"]').click(); return true`);
    check(
      'clicking an event bar chip opens it',
      await R("return !document.getElementById('chat-event-selected').hidden"),
    );
    await R('c.eventBar.unselect(); return true');
    await sim(
      `PIN ${JSON.stringify({ ...user('PinMod', { roles: ['MODERATOR'] }), uuid: 'pin-test', timestamp: now, data: `Pinned text ${emote}` })}`,
    );
    const pinBox = await R(
      "const l = document.querySelector('#chat-pinned-message .pinned-label').getBoundingClientRect(); const u = document.querySelector('#chat-pinned-message .msg-chat .user').getBoundingClientRect(); return { labelBottom: Math.round(l.bottom), nameTop: Math.round(u.top) }",
    );
    check('the pinned label doesn’t overlap the pinned message', pinBox.labelBottom <= pinBox.nameTop, pinBox);
    check(
      'PIN shows a pinned message',
      await R(
        "return document.getElementById('chat-pinned-message').classList.contains('active') && /Pinned text/.test(document.getElementById('chat-pinned-message').textContent)",
      ),
    );
    // XPOST uses "text" on the wire. Inspect the links locally without opening the post.
    const xpost = {
      uuid: 'xpost-test',
      handle: 'Example',
      url: 'https://x.com/Example/status/123',
      text: 'Post with its own text',
      timestamp: Date.now(),
      expirationTimestamp: Date.now() + 60_000,
    };
    const xpostFrame = `XPOST ${JSON.stringify(xpost)}`;
    await sim(xpostFrame);
    const xpostShown = await R(`
      const card = c.mainWindow.lastmessage.el;
      c.layout.eventBar.querySelector('[data-uuid="xpost-test"]').click();
      const selected = c.layout.eventSelected;
      return [card, selected].every(el => el.querySelector('.event-bottom')?.textContent.includes('Post with its own text') &&
        el.querySelector('.event-link')?.href === ${JSON.stringify(xpost.url)}) && c.layout.pinned.classList.contains('suppressed');`);
    check('X posts show their text and link in the chat and the expanded event card', xpostShown);
    await sim(`PAIDEVENTS ${JSON.stringify([xpostFrame])}`);
    check(
      'a paid-event replay keeps the selected event open when it is still active',
      await R(
        "return c.eventBar.isSelected() && c.layout.eventSelected.querySelector('[data-uuid]')?.dataset.uuid === 'xpost-test'",
      ),
    );
    await sim('PAIDEVENTS []');
    check(
      'an empty paid-event replay clears the bar, closes the removed card and reveals the current pin',
      await R(`return !c.layout.root.classList.contains('has-events') && !c.layout.eventBar.childElementCount &&
        c.layout.eventSelected.hidden && !c.layout.eventSelected.childElementCount &&
        c.layout.pinned.classList.contains('active') && !c.layout.pinned.classList.contains('suppressed');`),
    );
    await sim(
      `POLLSTART ${JSON.stringify({ canvote: true, myvote: -1, weighted: false, hidden: false, start: new Date().toISOString(), now: new Date().toISOString(), time: 30000, question: 'Test poll?', options: ['Yes', 'No'], totals: [0, 0], nick: 'PollMod', totalvotes: 0 })}`,
    );
    await sim(`VOTECAST ${JSON.stringify({ vote: 1, quantity: 3 })}`);
    await sim(`VOTECAST ${JSON.stringify({ vote: 2, quantity: 1 })}`);
    await wait(250);
    const poll = await R(
      "return { active: document.getElementById('chat-poll-frame').classList.contains('active'), votes: document.querySelector('.poll-votes').textContent, first: document.querySelector('.opt .opt-bar-value').textContent }",
    );
    check(
      'POLLSTART + VOTECAST render live results',
      poll.active && poll.votes === '4 votes' && poll.first === '75% (3 votes)',
      poll,
    );
    check(
      'typing a number while a poll runs is a vote',
      await R("return c.poll.isVoteFormat('2') && !c.poll.isVoteFormat('3')"),
    );
    const ballots = await R(`const sent = [];
      const send = c.source.send, isConnected = c.source.isConnected;
      try {
        c.source.send = (event, data) => { sent.push([event, data]); return true; };
        c.source.isConnected = () => true;
        c.setUser({ nick: 'PollTester', id: 920017 });
        c.send('2');
        c.send('/me 2');
        c.source.dispatchRaw('VOTECOUNTED {"vote":2}');
        return { sent, counted: !c.poll.canVote() && !!document.querySelector('.opt-marked[data-index="2"]') };
      } finally {
        c.source.send = send;
        c.source.isConnected = isConnected;
        c.setUser(null);
      }`);
    check(
      'an eligible voter can vote from a poll snapshot, and a numeric /me action remains a chat message',
      ballots.counted &&
        JSON.stringify(ballots.sent) ===
          JSON.stringify([
            ['CASTVOTE', { vote: '2' }],
            ['MSG', { data: '/me 2' }],
          ]),
      ballots,
    );
    const collapsedBefore = await R(
      "const old = c.bool('collapsepolls'); c.set('collapsepolls', true, false); return old",
    );
    await sim(`POLLSTOP ${JSON.stringify({ totals: [3, 1], totalvotes: 4 })}`);
    check(
      'POLLSTOP announces the winner',
      (await lastLines(1))[0].includes('Option 1 won with 75% of the vote.'),
      await lastLines(1),
    );
    check(
      'a collapsed poll shows the winning option when voting ends',
      await R(`const frame = c.layout.pollFrame;
        const visible = [...frame.querySelectorAll('.opt')].filter(opt => opt.getClientRects().length);
        return frame.classList.contains('poll-collapsed') && visible.length === 1 &&
          visible[0].querySelector('.opt-bar-option').textContent === 'Yes';`),
    );
    await R(`c.set('collapsepolls', ${collapsedBefore}, false); return true`);
    await sim(`PRIVMSG ${JSON.stringify({ ...user('Whisperer'), timestamp: now, data: 'psst', messageid: 123 })}`);
    check(
      'PRIVMSG raises the unread whisper badge',
      await R("return c.totalUnread() === 1 && !document.querySelector('#chat-tools-wrap .badge').hidden"),
    );
    await sim(`ERR ${JSON.stringify({ description: 'throttled' })}`);
    check(
      'ERR shows the official error text',
      (await lastLines(1))[0].includes('Throttled! You were trying to send messages too fast'),
      await lastLines(1),
    );
    const selfNick = await R('return c.user.displayName');
    await sim(`MSG ${JSON.stringify({ ...user(selfNick), timestamp: now + 20, data: 'my own line' })}`);
    const own = await R(
      "const m = c.mainWindow.lastmessage; const s = getComputedStyle(m.el); return { own: m.isown, highlighted: m.el.classList.contains('msg-highlight'), bg: s.backgroundColor, shadow: s.boxShadow }",
    );
    check(
      'own messages are not highlighted or tinted',
      own.own && !own.highlighted && own.bg === 'rgba(0, 0, 0, 0)' && own.shadow === 'none',
      own,
    );
    await sim(`MSG ${JSON.stringify({ ...user('Mentioner'), timestamp: now + 21, data: `hey ${selfNick} look` })}`);
    check(
      'mentions of you by others are highlighted',
      await R("return c.mainWindow.lastmessage.el.classList.contains('msg-highlight')"),
    );
    await sim(`DEATH ${JSON.stringify({ ...user('Victim'), timestamp: now, data: 'Victim died', duration: 600 })}`);
    check('DEATH message', await R("return c.mainWindow.lastmessage.type === 'DEATH'"));
    for (const [event, payload] of [
      ['MUTE', { ...user('SomeMod', { roles: ['MODERATOR'] }), data: selfNick }],
      ['DEATH', { ...user(selfNick), data: 'Replayed death' }],
    ]) {
      const frame = `${event} ${JSON.stringify({ ...payload, timestamp: Date.now() - 180000, duration: 300 })}`;
      await sim(`HISTORY ${JSON.stringify([frame])}`);
      const placeholder = await R(`
        const text = c.input.el.placeholder;
        c.mutedTimer.stop();
        return text;
      `);
      check(`replayed ${event} shows the time left on the mute`, placeholder.includes('in 2 minutes'), placeholder);
    }
    await sim(
      `SUBONLY ${JSON.stringify({ ...user('M', { roles: ['MODERATOR'] }), timestamp: now, data: 'on', tier: 2 })}`,
    );
    check('SUBONLY toggles the badge for non-subs', await R("return !document.querySelector('.subonly-badge').hidden"));
    await sim(`SUBONLY ${JSON.stringify({ ...user('M', { roles: ['MODERATOR'] }), timestamp: now, data: 'off' })}`);
    await shot(wc, '2-events');

    // --- commands -----------------------------------------------------------
    const run = async (text) => {
      await R(
        `c.input.setValue(${JSON.stringify(text)}); c.input.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true;`,
      );
      await wait(150);
    };
    await run('/help');
    check(
      '/help lists commands',
      (await lastLines(2))[0].includes('/stalk, /s - Return a list of messages from <nick>.'),
      await lastLines(2),
    );
    check('/help ends with the feedback contact', (await lastLines(1))[0].includes('DM rod_rod'), await lastLines(1));
    const helpMenu = require('electron')
      .Menu.getApplicationMenu()
      ?.items.find((i) => i.role === 'help');
    check(
      'Help menu has Feature Requests & Bug Reports',
      !!helpMenu?.submenu?.items.some((i) => i.label.startsWith('Feature Requests')),
    );
    const aboutItem = helpMenu?.submenu?.items.find((item) => item.label === 'About DGGr');
    aboutItem?.click();
    check(
      'Help opens the shared About menu with the installed desktop version',
      await waitFor(
        () =>
          R(
            `return document.querySelector('[data-menu=about]:not([hidden]) [data-installed-version]')?.textContent === ${JSON.stringify('Version ' + app.getVersion())}`,
          ),
        3000,
      ),
    );
    await R("document.querySelector('[data-menu=about] .menu-close').click();");
    await require('./test-about.cjs')(R, check, waitFor, async (before, after) => {
      if (!(await R('return ' + before))) return false;
      await R("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));");
      return waitFor(() => R('return ' + after), 3000);
    });
    await R('c.openFeedback(); return true;');
    check(
      'Help › Feature Requests as a guest shows the note',
      /DM rod_rod.*Log in to send whispers/.test((await lastLines(1))[0]),
      await lastLines(1),
    );
    await run('/emotes');
    check(
      '/emotes lists emotes',
      (await lastLines(1))[0].includes('Available emotes:'),
      (await lastLines(1))[0].slice(0, 60),
    );
    await run('/ignore TestAlpha');
    check(
      '/ignore hides a user',
      await R(
        "return c.ignoring.has('testalpha') && c.mainWindow.messages.filter(m => m.user?.username === 'testalpha').every(m => m.el.style.display === 'none')",
      ),
    );
    await run('/unignore TestAlpha');
    check(
      '/unignore shows them again',
      await R(
        "return !c.ignoring.has('testalpha') && c.mainWindow.messages.filter(m => m.user?.username === 'testalpha' && m.type === 'USER').some(m => m.el.style.display !== 'none')",
      ),
    );
    await run('/highlight TestBravo');
    check('/highlight stores the nick', await R("return c.list('highlightnicks').includes('testbravo')"));
    await run('/unhighlight TestBravo');
    await run('/timestampformat HH:mm:ss');
    check(
      '/timestampformat changes the format',
      await R(
        "return c.timeFormat === 'HH:mm:ss' && /^\\d\\d:\\d\\d:\\d\\d$/.test(document.querySelector('.chat-lines time').textContent)",
      ),
    );
    await run('/timestampformat HH:mm');
    await run('/maxlines 400');
    check('/maxlines', await R('return c.num("maxlines") === 400 && c.mainWindow.maxlines === 400'));
    await run('/maxlines 250');
    await run('/tag nobodyhere');
    check(
      '/tag requires the user to be present',
      (await lastLines(1))[0].includes('User must be present in chat to tag.'),
    );
    await run('/embed https://www.twitch.tv/destiny');
    check(
      '/embed opens Bigscreen in the browser',
      opened.includes('https://www.destiny.gg/bigscreen#twitch/destiny'),
      opened,
    );
    await run('/notacommand');
    check('unknown command', (await lastLines(1))[0].includes('Unknown command. Try /help'));
    const hostArgs = await R(`
      const originalHost = c.api.host;
      let args;
      c.api.host = async (...values) => { args = values; return { success: true }; };
      try {
        c.setUser({ nick: 'HostTest', id: 999902, roles: ['HOST'] });
        c.send(${JSON.stringify(`/host --display-name='Destiny stream' --title="Live right now" https://www.twitch.tv/destiny`)});
        return args;
      } finally {
        c.api.host = originalHost;
        c.setUser(null);
      }
    `);
    check(
      '/host passes quoted titles and display names to the API as complete values',
      JSON.stringify(hostArgs) ===
        JSON.stringify(['https://www.twitch.tv/destiny', 'Destiny stream', 'Live right now']),
      hostArgs,
    );
    await run('/w');
    check('/w validates the nick', (await lastLines(1))[0].includes('Invalid nick - /msg nick message'));
    await run('/stalk Destiny 2');
    const stalked = await waitFor(
      async () =>
        (await lastLines(4)).some((l) => /Stalked Destiny|No messages from Destiny|have to be logged in/.test(l)),
      20000,
    );
    check('/stalk queries the dgg API', stalked, await lastLines(4));
    await run('/r');
    check(
      '/r fills the reply command',
      (await R('return c.input.el.value')) === '/w Whisperer ',
      await R('return c.input.el.value'),
    );
    await R("c.input.setValue(''); return true");

    // --- sending as a guest -------------------------------------------------
    await run('hello world');
    check('typing as a guest asks to log in', await R("return !document.getElementById('chat-login-screen').hidden"));
    check('the unsent text is kept', (await R('return c.input.el.value')) === 'hello world');
    await R(
      "document.querySelector('#chat-login-screen [data-action=cancel]').click(); c.input.setValue(''); return true",
    );

    // --- autocomplete -------------------------------------------------------
    const stem = emote.slice(0, 3);
    await R(
      `c.input.setValue(''); c.input.el.value = ${JSON.stringify(stem)}; c.input.el.setSelectionRange(${stem.length}, ${stem.length}); c.input.el.dispatchEvent(new Event('input')); return true;`,
    );
    const ac = await R(
      "return { n: c.autocomplete.results.length, shown: document.getElementById('chat-auto-complete').classList.contains('active'), first: c.autocomplete.results[0]?.data }",
    );
    check('autocomplete suggests emotes', ac.n > 0 && ac.shown, ac);
    await R("c.input.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })); return true");
    const completed = await R('return c.input.el.value');
    check('Tab completes the word', completed === `${ac.first} `, completed);
    const completionCounts = await R(`
      const input = c.input.el;
      const counter = c.layout.charCount;
      const prefix = 'x'.repeat(400) + ' ';
      const matches = ['DggrCountFirst', 'DggrCountSecond'];
      for (const match of matches) c.autocomplete.add(match);
      c.input.setValue(prefix + 'DggrCount');
      input.dispatchEvent(new Event('input'));
      const startedHidden = counter.hidden;
      const countsMatch = matches.every((match) => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
        return input.value === prefix + match + ' ' && !counter.hidden &&
          counter.textContent === String(512 - input.value.length);
      });
      for (const match of matches) c.autocomplete.remove(match);
      return startedHidden && countsMatch;
    `);
    check('cycling through completions updates the character counter for each suggestion', completionCounts);
    const draft = `first line\n${stem}\nlast line`;
    const multiline = await R(`
      const input = c.input.el;
      input.value = ${JSON.stringify(draft)};
      const caret = ${'first line\n'.length + stem.length};
      input.setSelectionRange(caret, caret);
      input.dispatchEvent(new Event('input'));
      const match = c.autocomplete.results[0]?.data;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      return { match, value: input.value, caret: input.selectionStart };
    `);
    check(
      'Tab completes an emote inside a multiline draft without changing the other lines',
      !!multiline.match &&
        multiline.value === `first line\n${multiline.match}\nlast line` &&
        multiline.caret === `first line\n${multiline.match}`.length,
      multiline,
    );
    await R("c.input.setValue(''); c.autocomplete.reset(); return true");
    await R(
      `c.input.history.add('history one'); c.input.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })); return true`,
    );
    check('Up arrow recalls input history', (await R('return c.input.el.value')) === 'history one');
    const historyCounter = await R(`
      const input = c.input.el;
      const counter = c.layout.charCount;
      const press = (key) => input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      c.input.history.add('x'.repeat(430));
      c.input.setValue('Unsent draft');
      press('ArrowUp');
      const recalled = input.value.length === 430 && !counter.hidden && counter.textContent === '82';
      press('ArrowDown');
      return { recalled, restored: input.value === 'Unsent draft' && counter.hidden };
    `);
    check(
      'input history refreshes the character counter when recalling and restoring a draft',
      historyCounter.recalled && historyCounter.restored,
      historyCounter,
    );
    await R("c.input.setValue(''); return true");

    const pastedRecall = await R(`
      const input = c.input.el;
      const press = (key) => input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      c.input.history.add('recalled message');
      c.input.setValue('original draft');
      press('ArrowUp');
      input.setRangeText(' with paste', input.value.length, input.value.length, 'end');
      input.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', data: ' with paste' }));
      press('ArrowDown');
      return input.value;
    `);
    check('a context-menu paste into recalled history survives Down', pastedRecall === 'recalled message with paste');
    await R("c.input.setValue(''); return true");

    // --- menus --------------------------------------------------------------
    await R("document.querySelector('[data-tool=emotes]').click(); return true");
    await wait(300);
    const emoteMenu = await R(
      "const m = document.querySelector('[data-menu=emotes]'); return { open: !m.hidden, items: m.querySelectorAll('.emote-item').length, sections: [...m.querySelectorAll('.emote-section-title')].map(s => s.textContent) }",
    );
    check(
      'emote menu lists emotes by tier',
      emoteMenu.open && emoteMenu.items > 100 && emoteMenu.sections.includes('All users'),
      emoteMenu,
    );
    await shot(wc, '3-emote-menu');
    await R("document.querySelector('[data-menu=emotes] .emote-item:not(.disabled)').click(); return true");
    check(
      'clicking an emote inserts it',
      /\S+ $/.test(await R('return c.input.el.value')),
      await R('return c.input.el.value'),
    );
    await R("c.input.setValue(''); return true");

    await R("document.querySelector('[data-tool=settings]').click(); return true");
    await wait(200);
    await R("const cb = document.querySelector('[data-menu=settings] input[name=showtime]'); cb.click(); return true");
    check(
      'settings: Show time toggles timestamps',
      await R(
        "return c.bool('showtime') && getComputedStyle(document.querySelector('.chat-lines .time')).display !== 'none'",
      ),
    );
    check(
      'settings are saved locally',
      await R(
        "return JSON.parse(localStorage.getItem('chat.settings')).some(([k, v]) => k === 'showtime' && v === true)",
      ),
    );
    check(
      'profile writes send the newest setting after the older request settles',
      await R(`
        const originalSettings = new Map(c.settings);
        const keys = ['chat.settings.synced', 'chat.settings.pending'];
        const stored = keys.map((k) => localStorage.getItem(k));
        const getSettings = c.api.getSettings;
        const saveSettings = c.api.saveSettings;
        const requests = [];
        try {
          c.api.getSettings = async () => [...originalSettings];
          c.api.saveSettings = (entries) => new Promise((resolve) => requests.push({ entries, resolve }));
          c.setUser({ nick: 'SettingsTest', id: 999901 });
          localStorage.setItem(keys[0], '999901');
          localStorage.removeItem(keys[1]);
          await c.loadSettings();
          c.set('showtime', false);
          c.set('showtime', true);
          const oneAtATime = requests.length === 1 && new Map(requests[0].entries).get('showtime') === false;
          requests[0]?.resolve(true);
          await new Promise((resolve) => setTimeout(resolve, 0));
          const second = requests[1];
          const pending = localStorage.getItem(keys[1]) !== null;
          second?.resolve(true);
          await new Promise((resolve) => setTimeout(resolve, 0));
          return oneAtATime && pending && !!second && new Map(second.entries).get('showtime') === true &&
            localStorage.getItem(keys[1]) === null;
        } finally {
          c.setUser(null);
          for (const request of requests) request.resolve(false);
          c.setSettings(originalSettings);
          c.cacheSettings();
          keys.forEach((key, i) => stored[i] === null ? localStorage.removeItem(key) : localStorage.setItem(key, stored[i]));
          c.api.getSettings = getSettings;
          c.api.saveSettings = saveSettings;
        }
      `),
    );
    check(
      'editing settings after a failed profile read retries the read and syncs the latest edit',
      await R(`
        const originalSettings = new Map(c.settings);
        const keys = ['chat.settings.synced', 'chat.settings.pending'];
        const stored = keys.map((k) => localStorage.getItem(k));
        const getSettings = c.api.getSettings;
        const saveSettings = c.api.saveSettings;
        const uploads = [];
        let reads = 0;
        let finishRead;
        try {
          c.api.getSettings = () => ++reads === 1 ? Promise.resolve(null) : new Promise((resolve) => { finishRead = resolve; });
          c.api.saveSettings = async (entries) => { uploads.push(new Map(entries)); return true; };
          c.setUser({ nick: 'SettingsTest', id: 999901 });
          localStorage.setItem(keys[0], '999901');
          localStorage.removeItem(keys[1]);
          await c.loadSettings();
          c.set('customhighlight', ['first edit']);
          c.set('customhighlight', ['latest edit']);
          const keptPending = reads === 2 && uploads.length === 0 && localStorage.getItem(keys[1]) !== null;
          finishRead?.([...originalSettings]);
          await new Promise((resolve) => setTimeout(resolve, 0));
          return keptPending && uploads.length === 1 && uploads[0].get('customhighlight')?.[0] === 'latest edit' &&
            localStorage.getItem(keys[1]) === null;
        } finally {
          c.setUser(null);
          finishRead?.(null);
          c.setSettings(originalSettings);
          c.cacheSettings();
          keys.forEach((key, i) => stored[i] === null ? localStorage.removeItem(key) : localStorage.setItem(key, stored[i]));
          c.api.getSettings = getSettings;
          c.api.saveSettings = saveSettings;
        }
      `),
    );
    await shot(wc, '4-settings');
    await R(
      "document.querySelector('[data-menu=settings] input[name=showtime]').click(); document.querySelector('[data-menu=settings] .menu-close').click(); return true",
    );

    await R("document.querySelector('[data-tool=users]').click(); return true");
    await wait(400);
    const users = await R(
      "const m = document.querySelector('[data-menu=users]'); return { open: !m.hidden, entries: m.querySelectorAll('.user-entry').length, sections: [...m.querySelectorAll('.section .title')].map(t => t.textContent).slice(0, 4) }",
    );
    check('user list menu', users.open && users.entries > 20, users);
    const memberDelta = await R(`
      const list = document.querySelector('[data-menu=users] .user-sections');
      const search = document.querySelector('[data-menu=users] input[type=search]');
      const previousSearch = search.value;
      search.value = 'PresenceTest';
      search.dispatchEvent(new Event('input'));
      const a = { id: 986521, nick: 'PresenceTestA', features: ['admin'] };
      const b = { id: 986522, nick: 'PresenceTestB', features: ['moderator'] };
      const dispatch = (event, data) => c.source.dispatchRaw(event + ' ' + JSON.stringify(data));
      const section = () => list.querySelector('[data-username=presencetesta]')?.closest('.section')?.dataset.section;
      const observer = new MutationObserver(() => {});
      try {
        observer.observe(list, { childList: true });
        dispatch('USERSDELTA', { users: [a, b] });
        const singleUpdate = observer.takeRecords().length === 1;
        const before = section();
        dispatch('UPDATEUSER', { ...a, features: ['flair42'] });
        const after = section();
        dispatch('USERSDELTA', { removed: [a, b], users: [a] });
        return { singleUpdate, before, after, rejoined: section() === 'Admin' && c.users.has('presencetesta'),
          left: !list.querySelector('[data-username=presencetestb]') && !c.users.has('presencetestb') };
      } finally {
        observer.disconnect();
        dispatch('USERSDELTA', { removed: [a, b] });
        search.value = previousSearch;
        search.dispatchEvent(new Event('input'));
      }`);
    check(
      'an open member list updates a presence batch once and immediately moves a user to their new tier',
      memberDelta.singleUpdate &&
        memberDelta.before === 'Admin' &&
        memberDelta.after === 'Subscriber Tier 5' &&
        memberDelta.rejoined &&
        memberDelta.left,
      memberDelta,
    );
    await R("document.querySelector('[data-menu=users] .menu-close').click(); return true");

    // Right-click a real user in chat -> user info card with rustlesearch history.
    const nick = await R(
      "const u = document.querySelector('.chat-lines .msg-user:not(.msg-historical) .user'); const r = u.getBoundingClientRect(); u.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 2, clientY: r.top + 2 })); return u.textContent",
    );
    await wait(300);
    check(
      'right-click a name opens the user card',
      await R('return !document.querySelector(\'[data-menu="user-info"]\').hidden'),
      nick,
    );
    const history = await waitFor(
      () =>
        R(
          "const s = document.querySelector('.user-info-history'); return s.querySelectorAll('.msg-chat').length > 1 || /No recent|Could not/.test(document.querySelector('[data-menu=\"user-info\"] .muted.small').textContent)",
        ),
      15000,
    );
    const header = await waitFor(
      () =>
        R(
          "return document.querySelector('[data-menu=\"user-info\"] .username').textContent.length > 0 && /Joined:/.test(document.querySelector('.user-info-details').textContent)",
        ),
      10000,
    );
    check(
      'user card shows profile details (userinfo API)',
      header,
      await R("return document.querySelector('.user-info-details').textContent.slice(0, 80)"),
    );
    check(
      'user card loads recent messages (rustlesearch)',
      history,
      await R("return document.querySelectorAll('.user-info-history .msg-chat').length"),
    );
    await shot(wc, '5-user-info');
    await R('document.querySelector(\'[data-menu="user-info"] .menu-close\').click(); return true');
    const profileActivity = await R(`
      const menu = c.menus.get('user-info');
      const fetched = c.api.userInfo, logs = c.api.rustleLogs;
      const nick = 'ProfileHistoryTest';
      const newest = Date.now() - 3_600_000;
      let finishProfile;
      c.api.userInfo = () => new Promise(resolve => { finishProfile = resolve; });
      c.api.rustleLogs = async () => [{ text: 'Recent public message', timestamp: newest }];
      const timestamp = () => menu.el.querySelector('.user-info-details time')?.dateTime;
      try {
        menu.open(nick, null, 10, 10);
        await Promise.resolve();
        const fromHistory = timestamp() === new Date(newest).toISOString();
        finishProfile({ nick, bio: 'Profile arrived after history.' });
        await Promise.resolve();
        const retained = fromHistory && timestamp() === new Date(newest).toISOString();
        menu.open('MissingProfileTest', null, 10, 10);
        finishProfile(null);
        await Promise.resolve();
        const missing = menu.el.querySelector('.user-info-details').textContent.includes('User not found') &&
          !menu.el.querySelector('.user-identity-link') &&
          !!menu.el.querySelector('.user-info-actions').closest('[hidden]') &&
          !!menu.el.querySelector('.user-info-history').closest('[hidden]');
        return { retained, missing };
      } finally {
        c.api.userInfo = fetched;
        c.api.rustleLogs = logs;
        menu.hide();
      }`);
    check(
      'a user card keeps the newest public history timestamp when the profile arrives later',
      profileActivity.retained,
    );
    check('a missing profile hides its actions, profile link and history', profileActivity.missing);

    // Right-click an emote -> tooltip
    await R(
      "const e = document.querySelector('.chat-lines .text .emote'); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 50 })); return true",
    );
    check(
      'right-click an emote opens its card',
      await R(
        "return !document.querySelector('[data-menu=\"emote-tooltip\"]').hidden && !!document.querySelector('.emote-tooltip .emote-name').textContent",
      ),
    );
    await R("document.querySelector('.emote-favorite').click(); return true");
    check('favorite an emote', await R('return c.favoriteEmotes.size === 1'));
    await R(
      "document.querySelector('.emote-favorite').click(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); return true",
    );

    // Focus by clicking a username
    await R("document.querySelector('.chat-lines .msg-user .user').click(); return true");
    check(
      'clicking a name focuses that user',
      await R("return c.focus.isFocused() && document.getElementById('app').classList.contains('focus')"),
    );
    await R('c.focus.clearFocus(); return true');

    const focusSelection = await R(`
      const old = c.bool('focusmentioned');
      const line = (nick, data, features = []) => {
        c.source.dispatchRaw('MSG ' + JSON.stringify({ nick, data, features, timestamp: Date.now() }));
        return c.mainWindow.lastmessage.el;
      };
      const bright = el => getComputedStyle(el).opacity === '1';
      try {
        c.set('focusmentioned', false, false);
        const author = line('Flair13', 'I am Flair13');
        const supporter = line('FocusTester', 'hello Flair13', ['flair13']);
        const badge = supporter.querySelector('.flair[data-flair="flair13"]');
        badge.click();
        const flairOnly = bright(supporter) && !bright(author) && !c.focus.isFocusedOn('Flair13');
        author.querySelector('.user').click();
        const both = bright(supporter) && bright(author) && c.focus.isFocusedOn('Flair13');
        badge.click();
        const nickOnly = !bright(supporter) && bright(author) && c.focus.isFocusedOn('Flair13');
        c.setSettings(new Map([['focusmentioned', true]]));
        const includesMentions = bright(supporter);
        c.setSettings(new Map([['focusmentioned', false]]));
        const excludesMentions = !bright(supporter);
        c.focus.clearFocus();
        const selfMention = author.querySelector('.chat-user');
        selfMention.click();
        const selfOn = c.focus.isFocusedOn('Flair13') && bright(author) && !bright(supporter);
        selfMention.click();
        return { flairOnly, both, nickOnly, includesMentions, excludesMentions, selfOn, selfOff: !c.focus.isFocused() };
      } finally {
        c.focus.clearFocus();
        c.set('focusmentioned', old, false);
      }`);
    check(
      'username and flair focus can be selected and removed independently when their names match',
      focusSelection.flairOnly && focusSelection.both && focusSelection.nickOnly,
      focusSelection,
    );
    check(
      'applying profile settings updates focused mentions, and clicking a self-mention toggles focus once',
      focusSelection.includesMentions &&
        focusSelection.excludesMentions &&
        focusSelection.selfOn &&
        focusSelection.selfOff,
      focusSelection,
    );

    // Whisper window
    await R("c.openConversation('Whisperer'); return true");
    await wait(300);
    check(
      'whisper conversation opens as a tab',
      await R(
        "return c.getActiveWindow().name === 'whisperer' && !document.getElementById('chat-windows-select').hidden",
      ),
    );
    await run('/exit');
    check('/exit closes it', await R("return c.getActiveWindow() === c.mainWindow && !c.windows.has('whisperer')"));

    // Let chat grow while someone is reading, then replay history and switch tabs.
    const scrollback = await R(`
      const main = c.mainWindow;
      const limit = main.maxlines;
      const originalMessages = [...main.messages];
      const inbox = c.api.inbox;
      const getSettings = c.api.getSettings;
      const send = c.source.send;
      const isConnected = c.source.isConnected;
      const addHistory = c.input.history.add;
      const settingsKeys = ['chat.settings', 'chat.settings.synced', 'chat.settings.pending'];
      const storedSettings = settingsKeys.map((key) => localStorage.getItem(key));
      const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      let sequence = 0;
      const frame = () => 'MSG ' + JSON.stringify({
        nick: 'ScrollbackWriter', id: 903841, timestamp: ${now} + 5000 + sequence,
        data: 'Scrollback message ' + sequence++,
      });
      try {
        c.api.inbox = async () => [];
        main.maxlines = 100;
        for (let i = 0; i < 100; i += 1) c.source.dispatchRaw(frame());
        await pause(350);
        main.lines.scrollTop = 80;
        await pause(120);
        const readingAt = main.lines.scrollTop;
        const reading = () => !main.wasPinned && readingAt > 0 && main.lines.scrollTop === readingAt;
        for (let i = 0; i < 80; i += 1) c.source.dispatchRaw(frame());
        await pause(350);
        const incoming = reading() && main.messages.length > main.maxlines;

        c.source.dispatchRaw('HISTORY ' + JSON.stringify([frame(), frame()]));
        await pause(120);
        const replay = reading();

        c.setUser({ nick: 'ScrollbackReader', id: 903842 });
        c.api.getSettings = async () => [...c.settings];
        localStorage.setItem(settingsKeys[1], '903842');
        localStorage.removeItem(settingsKeys[2]);
        await c.loadSettings();
        await pause(120);
        const profileReload = reading();
        c.setUser(null);
        main.maxlines = 100;

        main.lines.scrollTop = readingAt;
        await pause(120);
        c.openConversation('ScrollbackBuddy');
        await pause(120);
        c.layout.tabs.querySelector('.win-main').click();
        await pause(120);
        const tabs = reading();

        main.lines.scrollTop = readingAt;
        await pause(350);
        main.el.querySelector('.chat-scroll-notify').click();
        await pause(350);
        const caughtUp = main.pinned && main.messages.length === main.maxlines &&
          main.lines.childElementCount === main.maxlines && main.lastmessage.message === 'Scrollback message 181';
        const retained = main.messages.length;

        // Keep all sends local while simulating messages lost during a series of network interruptions.
        c.source.send = () => true;
        c.source.isConnected = () => true;
        c.input.history.add = () => {};
        const sender = { nick: 'ScrollbackReader', id: 903842 };
        c.setUser(sender);
        main.maxlines = 4;
        let lateEchoes = true;
        let pendingReleased = true;
        for (let i = 0; i < 4; i += 1) {
          const text = 'A late echo ' + i;
          c.send(text);
          const local = main.lastmessage;
          for (let j = 0; j < 5; j += 1) c.source.dispatchRaw(frame());
          await pause(350);
          pendingReleased &&= !local.el.isConnected && !c.unresolved.includes(local);
          c.source.dispatchRaw('MSG ' + JSON.stringify({ ...sender, data: text, timestamp: ${now} + 12000 + i }));
          lateEchoes &&= main.lastmessage.message === text && main.lastmessage.el.isConnected;
        }
        return { incoming, replay, profileReload, tabs, caughtUp, retained, pendingReleased, lateEchoes };
      } finally {
        c.api.inbox = inbox;
        c.api.getSettings = getSettings;
        c.source.send = send;
        c.source.isConnected = isConnected;
        c.input.history.add = addHistory;
        c.setUser(null);
        settingsKeys.forEach((key, i) => storedSettings[i] === null ? localStorage.removeItem(key) : localStorage.setItem(key, storedSettings[i]));
        c.removeWindow('scrollbackbuddy');
        main.maxlines = limit;
        main.messages = originalMessages;
        main.lastmessage = originalMessages.at(-1) ?? null;
        main.lines.replaceChildren(...originalMessages.map((message) => message.el));
        c.applySettings(false);
        main.scrollBottom();
      }
    `);
    check('scrollback grows without disturbing a reader while chat is busy', scrollback.incoming, scrollback);
    check('replaying missed chat keeps the reader at the same spot', scrollback.replay, scrollback);
    check(
      'reloading profile settings on reconnect keeps the reader at the same spot',
      scrollback.profileReload,
      scrollback,
    );
    check('returning from a whisper tab keeps the reader at the same spot', scrollback.tabs, scrollback);
    check('catching up trims scrollback even when chat is idle', scrollback.caughtUp, scrollback);
    check(
      'scrollback releases trimmed pending lines and displays late echoes',
      scrollback.pendingReleased && scrollback.lateEchoes,
      scrollback,
    );

    // The website supplies a tag for this host. The installed client must use the sender's complete URL.
    const postedAmazon = 'https://www.amazon.com/dp/B000?ref=a%20b&tag=author-20#reviews';
    const amazonFrame = `MSG ${JSON.stringify({ ...user('AmazonPoster'), timestamp: Date.now(), data: postedAmazon })}`;
    await R(`
      const originalTags = c.config.amazonTags;
      try {
        c.config.amazonTags = { 'www.amazon.com': 'upstream-fixture-20' };
        c.source.dispatchRaw(${JSON.stringify(amazonFrame)});
      } finally {
        c.config.amazonTags = originalTags;
      }
    `);
    opened.length = 0;
    await R("document.querySelector('[data-username=amazonposter] a.externallink').click();");
    check(
      'Amazon links open with the sender’s query, tag and fragment intact',
      await waitFor(() => opened.includes(postedAmazon), 3000),
    );

    // Links open in the system browser
    opened.length = 0;
    await R(
      "const a = document.createElement('a'); a.href = 'https://example.com/from-chat'; a.target = '_blank'; document.querySelector('.chat-lines').append(a); a.click(); a.remove(); return true",
    );
    await waitFor(() => opened.length > 0, 3000);
    check('links open in the browser', opened[0] === 'https://example.com/from-chat', opened);

    await require('./test-x-post-consent.cjs')({ R, check });

    // Desktop previews still appear on hover and one click opens the link.
    const previewId = 'Ctx' + Date.now().toString(36).slice(-8).padStart(8, '0');
    const previewUrl = 'https://youtu.be/' + previewId;
    const frame = 'MSG ' + JSON.stringify({ ...user('PreviewPoster'), timestamp: Date.now(), data: previewUrl });
    const beforePreview = opened.length;
    const retriedPreview = await R(`
      const original = c.api.youtubeOEmbed;
      let attempts = 0;
      c.api.youtubeOEmbed = async (id) => {
        if (id !== ${JSON.stringify(previewId)}) throw new Error('Other video');
        if (++attempts === 1) throw new Error('simulated offline preview');
        return { title: 'Test preview', author_name: 'Test channel', thumbnail_url: '' };
      };
      try {
        c.source.dispatchRaw(${JSON.stringify(frame)});
        const link = c.mainWindow.messages.find(m => m.message === ${JSON.stringify(previewUrl)}).el.querySelector('a.externallink');
        const hover = () => link.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        const leave = () => link.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
        const tip = document.querySelector('.link-preview-tip');
        // Observe the actual render before a later chat scroll can legitimately dismiss the tooltip.
        const hoverUntilShown = () => new Promise(resolve => {
          const finish = ok => { observer.disconnect(); clearTimeout(timeout); resolve(ok); };
          const observer = new MutationObserver(() => {
            if (!tip.hidden && tip.querySelector('strong')?.textContent === 'Test preview') finish(true);
          });
          const timeout = setTimeout(() => finish(false), 1200);
          observer.observe(tip, { childList: true, attributes: true });
          hover();
        });
        hover();
        await new Promise(resolve => setTimeout(resolve, 0));
        const hiddenAfterFailure = tip.hidden;
        leave();
        const recovered = await hoverUntilShown();
        leave();
        const cached = await hoverUntilShown();
        link.click();
        return { hiddenAfterFailure, recovered, cached, attempts };
      } finally {
        c.api.youtubeOEmbed = original;
      }
    `);
    check(
      'link previews retry after a network failure and cache the successful preview',
      retriedPreview.hiddenAfterFailure && retriedPreview.recovered && retriedPreview.attempts === 2,
      retriedPreview,
    );
    const clickedOnce = await waitFor(() => opened.slice(beforePreview).includes(previewUrl), 3000);
    check(
      'desktop links preview on hover and open on the first click',
      retriedPreview.cached &&
        clickedOnce &&
        opened.slice(beforePreview).filter((url) => url === previewUrl).length === 1,
      { ...retriedPreview, opened: opened.slice(beforePreview) },
    );

    // --- background app: tray, close-to-tray, notifications --------------------
    const bg = background();
    fs.writeFileSync(path.join(outDir, 'tray-normal.png'), bg.iconPng(false));
    fs.writeFileSync(path.join(outDir, 'tray-dot.png'), bg.iconPng(true));
    check('tray icon is created', !!bg.tray && !bg.tray.isDestroyed(), bg.tray ? 'tray' : null);
    const prefs = await R('return await window.dggDesktop.prefs.get()');
    check(
      'app prefs default to background-friendly values',
      prefs.closeToTray &&
        prefs.notifyMentions &&
        prefs.notifyWhispers &&
        !prefs.startAtLogin &&
        prefs.canStartAtLogin === false,
      prefs,
    );
    await R("document.querySelector('[data-tool=settings]').click(); return true");
    await wait(300);
    const panel = await R(
      "const q = (n) => document.querySelector(`[data-menu=settings] input[name=app-${n}]`); return { mentions: q('notifyMentions').checked, tray: q('closeToTray').checked, login: q('startAtLogin').disabled }",
    );
    check('settings panel shows the background options', panel.mentions && panel.tray && panel.login, panel);
    const upSel = await R(
      "const s = document.querySelector('[data-menu=settings] select[name=app-uploadHost]'); return { value: s && s.value, options: s ? [...s.options].map((o) => o.value).join(',') : '' }",
    );
    check(
      'settings offer the upload sites (kappalol.com by default)',
      upSel.value === 'femboy' && upSel.options === 'femboy,imgur,litterbox',
      upSel,
    );
    await R("document.querySelector('[data-menu=settings] .menu-close').click(); return true");

    // Upload button: the chosen site in its own window and session; its link lands in the input.
    check(
      'upload button sits right of emotes and whispers',
      (await R(
        "return [...document.querySelectorAll('#chat-tools-wrap .tools-left .tool-btn')].map((b) => b.dataset.tool).join(',')",
      )) === 'emotes,whispers,upload',
    );
    await R("document.querySelector('[data-tool=upload]').click(); return true");
    await waitFor(() => !!getUploadWindow(), 5000);
    const uw = getUploadWindow();
    await waitFor(() => uw && /^https:\/\/kappalol\.com\//.test(uw.webContents.getURL()), 20000);
    check(
      'upload button opens kappalol.com in an app window',
      !!uw && /^https:\/\/kappalol\.com\//.test(uw.webContents.getURL()) && uw.webContents.session !== dggSession(),
      uw && uw.webContents.getURL(),
    );
    const dggInUpload = (await uploadSession().cookies.get({})).filter((c) => /destiny\.gg$/.test(c.domain || ''));
    check('upload window gets no destiny.gg cookies', dggInUpload.length === 0, dggInUpload.length);
    await R("window.dggDesktop.prefs.setUploadHost('litterbox'); return true");
    await waitFor(() => settings().uploadHost === 'litterbox', 3000);
    const hostNow = await R('return (await window.dggDesktop.prefs.get()).uploadHost');
    check(
      'upload site can be changed (app-only pref)',
      settings().uploadHost === 'litterbox' && hostNow === 'litterbox',
    );
    if (uw && !uw.isDestroyed()) uw.close();
    await waitFor(() => !getUploadWindow(), 3000);

    // Litterbox expiry: shown in Settings only for Litterbox, and preselected on its page.
    await R("window.dggDesktop.prefs.setLitterboxExpiry('24h'); return true");
    await waitFor(() => settings().litterboxExpiry === '24h', 3000);
    await R("document.querySelector('[data-tool=settings]').click(); return true");
    await waitFor(
      () => R("return document.querySelector('[data-menu=settings] select[name=app-litterboxExpiry]').value === '24h'"),
      3000,
    );
    check(
      'Settings opens the bundled DGGr and Chromium license texts',
      await require('./test-software-notices.cjs')(R, waitFor, 'Chromium / Node.js'),
    );
    const expiryUi = await R(
      "const s = document.querySelector('[data-menu=settings] select[name=app-litterboxExpiry]'); return { value: s.value, shown: !s.closest('label').hidden, options: [...s.options].map((o) => o.value).join(',') }",
    );
    check(
      'Litterbox expiry setting shows for Litterbox (saved value, site choices)',
      expiryUi.shown && expiryUi.value === '24h' && expiryUi.options === '1h,12h,24h,72h',
      expiryUi,
    );
    await R("document.querySelector('[data-tool=upload]').click(); return true");
    await waitFor(() => !!getUploadWindow(), 5000);
    const lw2 = getUploadWindow();
    const picked = await waitFor(
      () =>
        lw2 &&
        lw2.webContents.executeJavaScript(
          "(() => { const t = document.querySelector('[name=time]'); return !!t && t.value === '24h'; })()",
        ),
      25000,
    );
    check('Litterbox page opens with the chosen expiry selected', picked);
    await R("window.dggDesktop.prefs.setLitterboxExpiry('72h'); return true");
    await waitFor(() => settings().litterboxExpiry === '72h', 3000);
    await R("document.querySelector('[data-tool=upload]').click(); return true");
    const updatedExpiry = await waitFor(
      () =>
        lw2 &&
        getUploadWindow() === lw2 &&
        lw2.webContents.executeJavaScript("document.querySelector('[name=time]')?.value === '72h'"),
      3000,
    );
    check('reopening the same Litterbox window applies the changed expiry', updatedExpiry);
    if (lw2 && !lw2.isDestroyed()) lw2.close();
    await waitFor(() => !getUploadWindow(), 3000);
    await R(
      "window.dggDesktop.prefs.setUploadHost('femboy'); window.dggDesktop.prefs.setLitterboxExpiry('1h'); return true",
    );
    await waitFor(() => settings().uploadHost === 'femboy' && settings().litterboxExpiry === '1h', 3000);
    await waitFor(
      () =>
        R(
          "return document.querySelector('[data-menu=settings] select[name=app-litterboxExpiry]').closest('label').hidden",
        ),
      3000,
    );
    check(
      'Litterbox expiry setting is hidden for other upload sites',
      (await R(
        "return document.querySelector('[data-menu=settings] select[name=app-litterboxExpiry]').closest('label').hidden",
      )) === true,
    );
    await R("document.querySelector('[data-menu=settings] .menu-close')?.click(); return true");
    await R("c.input.setValue('look at this'); return true");
    deliverUploadLinks(['https://litter.catbox.moe/abc123.png', 'javascript:alert(1)']);
    await waitFor(() => R("return c.input.el.value.includes('litter.catbox.moe')"), 3000);
    const typed = await R('return c.input.el.value');
    check(
      'uploaded links are added to the message being written (https only)',
      typed === 'look at this https://litter.catbox.moe/abc123.png ',
      typed,
    );
    await R("c.input.setValue(''); return true");

    const uploadAutocomplete = await R(`
      c.autocomplete.add('DggrUploadCheck');
      c.input.setValue('DggrUpload');
      c.input.el.focus();
      c.input.el.dispatchEvent(new Event('input'));
      return c.autocomplete.results.some((result) => result.data === 'DggrUploadCheck');
    `);
    const simulatedUploadLink = 'https://litter.catbox.moe/abc123.png';
    deliverUploadLinks([simulatedUploadLink]);
    await waitFor(() => R(`return c.input.el.value.includes(${JSON.stringify(simulatedUploadLink)})`), 3000);
    const afterTab = await R(`
      const suggestions = c.autocomplete.results.length;
      c.input.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      return { suggestions, value: c.input.el.value };
    `);
    check(
      'an upload link clears old autocomplete suggestions and stays in the draft after Tab',
      uploadAutocomplete && afterTab.suggestions === 0 && afterTab.value === `DggrUpload ${simulatedUploadLink} `,
      afterTab,
    );

    const recalledForUpload = await R(`
      c.input.history.add('Recalled message');
      c.input.setValue('Unsent draft');
      c.input.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      return c.input.el.value;
    `);
    deliverUploadLinks([simulatedUploadLink]);
    await waitFor(() => R(`return c.input.el.value.includes(${JSON.stringify(simulatedUploadLink)})`), 3000);
    const afterDown = await R(`
      c.input.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      return c.input.el.value;
    `);
    check(
      'an upload link stays in the draft when the previous text came from sent-message history',
      recalledForUpload === 'Recalled message' && afterDown === `Recalled message ${simulatedUploadLink} `,
      afterDown,
    );
    await R("c.input.setValue(''); return true");

    // "Upload pasted images and videos": off by default; on, a pasted image goes to the
    // local upload fixture through its window and the resulting link
    // lands in the message. Text still pastes as usual.
    // Use DGGr's own launcher icon as the local fixture file.
    const LOGO = fs
      .readFileSync(
        path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res', 'mipmap-mdpi', 'ic_launcher.png'),
      )
      .toString('base64');
    const PASTE = (kind) =>
      `const dt = new DataTransfer();
       ${kind === 'image' ? "const png = Uint8Array.from(atob('" + LOGO + "'), (ch) => ch.charCodeAt(0)); dt.items.add(new File([png], 'image.png', { type: 'image/png' }));" : "dt.setData('text/plain', 'just text');"}
       const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
       c.input.el.dispatchEvent(e);
       return e.defaultPrevented;`;
    const pasteBox = await R(
      "const i = document.querySelector('[data-menu=settings] input[name=app-pasteUpload]'); const prev = i?.closest('label')?.previousElementSibling?.querySelector('select'); return { found: !!i, checked: i?.checked, after: prev?.name }",
    );
    check(
      'Settings has "Upload pasted images and videos" under the upload site, off by default',
      pasteBox.found &&
        pasteBox.checked === false &&
        pasteBox.after === 'app-uploadHost' &&
        settings().pasteUpload === false,
      pasteBox,
    );
    const offPaste = await R(PASTE('image'));
    await new Promise((r) => setTimeout(r, 1000));
    check('with it off, a pasted image pastes as usual (no upload)', offPaste === false && !getUploadWindow());
    await R("document.querySelector('[data-menu=settings] input[name=app-pasteUpload]').click(); return true");
    await waitFor(() => settings().pasteUpload === true, 3000);
    check('turning it on is saved at once', settings().pasteUpload === true);
    check('with it on, pasted text still pastes as usual', (await R(PASTE('text'))) === false);
    await R("window.dggDesktop.prefs.setUploadHost('litterbox'); return true");
    await waitFor(() => settings().uploadHost === 'litterbox', 3000);
    await waitFor(() => R("return c.uploadHostLabel?.startsWith('Litterbox')"), 3000);
    await R("c.input.setValue('pasted: '); return true");
    const onPaste = await R(PASTE('image'));
    await waitFor(() => !!getUploadWindow(), 5000);
    const pasteFolder = path.join(app.getPath('userData'), 'pasted-uploads');
    const copied = fs.existsSync(pasteFolder) ? fs.readdirSync(pasteFolder).length : 0;
    check('a pasted upload runs without showing its window', !!getUploadWindow() && !getUploadWindow().isVisible());
    check(
      'a pasted image opens the upload site with a private copy of the file',
      onPaste === true && !!getUploadWindow() && copied === 1,
      { onPaste, copied },
    );
    finishFirstUpload();
    const pastedLink = await waitFor(
      () => R("return c.input.el.value.startsWith('pasted: https://litter.catbox.moe/')"),
      60000,
    );
    check(
      'the local upload fixture returns a pasted image link to the message',
      pastedLink,
      await R('return c.input.el.value'),
    );
    await waitFor(() => !getUploadWindow(), 5000);
    await waitFor(() => !fs.existsSync(pasteFolder) || fs.readdirSync(pasteFolder).length === 0, 5000);
    check(
      'the copy of the pasted file is deleted once the upload window closes',
      !fs.existsSync(pasteFolder) || fs.readdirSync(pasteFolder).length === 0,
    );
    // The same through the real clipboard, the way Ctrl+V pastes a copied image or
    // screenshot. The user's clipboard is put back afterwards.
    {
      // This Electron's clipboard is async: read()/write() with ClipboardItems.
      const { clipboard, ClipboardItem } = require('electron');
      const saved = [];
      for (const item of await clipboard.read().catch(() => [])) {
        const data = {};
        for (const type of item.types) {
          try {
            data[type] = await item.getType(type);
          } catch {
            /* a format that can't be read back: left out */
          }
        }
        if (Object.keys(data).length) saved.push(new ClipboardItem(data));
      }
      try {
        const png = Buffer.from(LOGO, 'base64');
        await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
        win.show();
        win.focus();
        await R("c.input.setValue('clipboard: '); c.input.el.focus(); return true");
        win.webContents.paste();
        check(
          'Ctrl+V of an image on the clipboard uploads it and adds its link',
          await waitFor(() => R("return c.input.el.value.startsWith('clipboard: https://litter.catbox.moe/')"), 60000),
          await R('return c.input.el.value'),
        );
        await waitFor(() => !getUploadWindow(), 5000);
      } finally {
        if (saved.length) await clipboard.write(saved).catch(() => {});
        else clipboard.clear();
      }
    }
    // Drag and drop: files dropped on the chat or on the message box upload like a paste,
    // with a highlight while they're dragged over the window.
    const DRAG = (type, where, kind = 'image') =>
      `const dt = new DataTransfer();
       ${kind === 'image' ? "const png = Uint8Array.from(atob('" + LOGO + "'), (ch) => ch.charCodeAt(0)); dt.items.add(new File([png], 'dggr.png', { type: 'image/png' }));" : "dt.items.add(new File(['hello'], 'notes.txt', { type: 'text/plain' }));"}
       const el = ${where === 'input' ? 'c.input.el' : "document.querySelector('.chat-lines, .chat-output, #chat-output') || document.body"};
       const e = new DragEvent(${JSON.stringify(type)}, { dataTransfer: dt, bubbles: true, cancelable: true });
       el.dispatchEvent(e);
       return e.defaultPrevented;`;
    const overlay = () =>
      R(
        "const o = document.querySelector('.drop-upload-overlay'); return { shown: !!o && !o.hidden, text: o?.textContent ?? '', off: !!o?.classList.contains('off') }",
      );
    await R(DRAG('dragenter', 'chat'));
    const dragging = await overlay();
    check(
      'dragging a file over the window shows where it will be uploaded',
      dragging.shown && dragging.text === 'Drop to upload to Litterbox (catbox.moe, temporary)' && !dragging.off,
      dragging,
    );
    await new Promise((r) => setTimeout(r, 400)); // let it paint before the screenshot
    const box = await R(
      "const r = document.querySelector('.drop-upload-overlay').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), vw: innerWidth, vh: innerHeight }",
    );
    check('the drop highlight covers the window', box.w >= box.vw - 20 && box.h >= box.vh - 20, box);
    await shot(win.webContents, 'drop-upload-highlight');
    await R("c.input.setValue('dropped on chat: '); return true");
    check('dropping an image on the chat is taken for upload', (await R(DRAG('drop', 'chat'))) === true);
    check('the highlight goes away after the drop', (await overlay()).shown === false);
    check(
      'an image dropped on the chat is uploaded and its link goes into the message',
      await waitFor(
        () => R("return c.input.el.value.startsWith('dropped on chat: https://litter.catbox.moe/')"),
        60000,
      ),
      await R('return c.input.el.value'),
    );
    await waitFor(() => !getUploadWindow(), 5000);
    await R("c.input.setValue('dropped on box: '); return true");
    await R(DRAG('dragenter', 'input'));
    check('dropping an image on the message box is taken for upload', (await R(DRAG('drop', 'input'))) === true);
    check(
      'an image dropped on the message box is uploaded and its link goes into the message',
      await waitFor(() => R("return c.input.el.value.startsWith('dropped on box: https://litter.catbox.moe/')"), 60000),
      await R('return c.input.el.value'),
    );
    await waitFor(() => !getUploadWindow(), 5000);
    // Two drops right after each other: the second must not be lost when the first one's window closes.
    await R("c.input.setValue('two: '); return true");
    await R(DRAG('drop', 'chat'));
    await waitFor(() => R("return c.input.el.value.includes('litter.catbox.moe')"), 60000);
    await R(DRAG('drop', 'input'));
    check(
      'a second drop right after the first one also uploads',
      await waitFor(() => R('return (c.input.el.value.match(/litter[.]catbox[.]moe/g) || []).length === 2'), 60000),
      await R('return c.input.el.value'),
    );
    await waitFor(() => !getUploadWindow(), 5000);
    await R("c.input.setValue(''); return true");
    await R(DRAG('drop', 'chat', 'text'));
    await new Promise((r) => setTimeout(r, 800));
    check(
      'a dropped file that is not an image or video is not uploaded, and DGGr says why',
      !getUploadWindow() &&
        (await R("return document.body.textContent.includes('Only images and videos can be dropped here')")),
    );
    await R("window.dggDesktop.prefs.set('pasteUpload', false); return true");
    await waitFor(() => settings().pasteUpload === false, 3000);
    await R(DRAG('dragenter', 'chat'));
    const offDrag = await overlay();
    await R(DRAG('drop', 'chat'));
    await new Promise((r) => setTimeout(r, 800));
    check(
      'with the setting off, dragging says how to turn it on and a drop uploads nothing',
      offDrag.shown && offDrag.off && offDrag.text.includes('in Settings') && !getUploadWindow(),
      offDrag,
    );
    await R(
      "window.dggDesktop.prefs.set('pasteUpload', false); window.dggDesktop.prefs.setUploadHost('femboy'); c.input.setValue(''); return true",
    );
    await waitFor(() => settings().pasteUpload === false && settings().uploadHost === 'femboy', 3000);

    notes.length = 0;
    win.close();
    await waitFor(() => !win.isVisible(), 3000);
    check('closing the window keeps the app running in the tray', !win.isDestroyed() && !win.isVisible());
    check(
      'first close explains the tray once',
      notes.some((n) => n.title === 'DGGr is still running'),
      notes.map((n) => n.title),
    );

    notes.length = 0;
    const me = await R('return c.user.displayName');
    await sim(`MSG ${JSON.stringify({ ...user('PingerOne'), timestamp: Date.now(), data: `${me} are you there?` })}`);
    await waitFor(() => notes.length > 0, 3000);
    check(
      'a mention while in the tray shows a notification',
      notes.length === 1 && notes[0].title === 'PingerOne mentioned you' && notes[0].body === `${me} are you there?`,
      notes.map((n) => [n.title, n.body]),
    );
    check(
      'tray shows unseen notifications',
      bg.unseen === 1 && /1 new notification/.test(bg.tray.getToolTip?.() ?? '1 new notification'),
      bg.unseen,
    );
    await sim(`MSG ${JSON.stringify({ ...user('PingerOne'), timestamp: Date.now() + 1, data: 'no mention here' })}`);
    await wait(300);
    check('ordinary messages do not notify', notes.length === 1, notes.length);
    notes[0].onClick();
    await waitFor(() => win.isVisible(), 3000);
    check('clicking the notification brings the window back', win.isVisible());
    check(
      'clicking a mention notification shows that line',
      await waitFor(
        () => R("return /are you there\\?/.test(document.querySelector('.msg-revealed')?.textContent ?? '')"),
        3000,
      ),
    );

    // A history replay after a reconnect: mentions newer than anything seen were missed
    // while disconnected and notify; older ones were seen (or predate DGGr) and don't.
    win.hide();
    await wait(200);
    notes.length = 0;
    const replay = [
      `MSG ${JSON.stringify({ ...user('OldPinger'), timestamp: Date.now() - 3_600_000, data: `${me} old news` })}`,
      `MSG ${JSON.stringify({ ...user('MissedPinger'), timestamp: Date.now() + 5000, data: `${me} you missed this` })}`,
    ];
    await sim(`HISTORY ${JSON.stringify(replay)}`);
    await waitFor(() => notes.length > 0, 3000);
    await wait(300);
    check(
      'a history replay notifies only the mentions missed while disconnected',
      notes.length === 1 && notes[0].title === 'MissedPinger mentioned you',
      notes.map((n) => n.title),
    );
    notes[0]?.onClick();
    await waitFor(() => win.isVisible(), 3000);

    win.hide();
    await wait(200);
    notes.length = 0;
    await sim(
      `PRIVMSG ${JSON.stringify({ ...user('Whisperer2'), timestamp: Date.now(), data: 'psst again', messageid: 456 })}`,
    );
    await waitFor(() => notes.length > 0, 3000);
    check(
      'a whisper while in the tray shows a notification',
      notes[0]?.title === 'Whisperer2 whispered',
      notes.map((n) => n.title),
    );
    notes[0]?.onClick();
    await waitFor(() => R("return c.getActiveWindow().name === 'whisperer2'"), 3000);
    check(
      'clicking a whisper notification opens the conversation',
      win.isVisible() && (await R("return c.getActiveWindow().name === 'whisperer2'")),
    );
    await run('/exit');

    // "…only from people I've tagged": untagged senders don't notify, tagged ones do.
    await R(
      "window.dggDesktop.prefs.set('notifyMentionsTaggedOnly', true); window.dggDesktop.prefs.set('notifyWhispersTaggedOnly', true); return true",
    );
    await waitFor(() => settings().notifyMentionsTaggedOnly && settings().notifyWhispersTaggedOnly, 3000);
    win.hide();
    await wait(200);
    notes.length = 0;
    await sim(`MSG ${JSON.stringify({ ...user('UntaggedGuy'), timestamp: Date.now(), data: `${me} hello` })}`);
    await sim(
      `PRIVMSG ${JSON.stringify({ ...user('UntaggedGuy'), timestamp: Date.now(), data: 'psst', messageid: 457 })}`,
    );
    await wait(400);
    check(
      'tagged-only: untagged senders do not notify',
      notes.length === 0,
      notes.map((n) => n.title),
    );
    await R("c.taggedNicks.set('taggedpal', 'green'); return true");
    await sim(`MSG ${JSON.stringify({ ...user('TaggedPal'), timestamp: Date.now(), data: `${me} hey` })}`);
    await sim(
      `PRIVMSG ${JSON.stringify({ ...user('TaggedPal'), timestamp: Date.now(), data: 'psst', messageid: 458 })}`,
    );
    await waitFor(() => notes.length >= 2, 3000);
    check(
      'tagged-only: tagged senders still notify (mention and whisper)',
      notes.some((n) => n.title === 'TaggedPal mentioned you') && notes.some((n) => n.title === 'TaggedPal whispered'),
      notes.map((n) => n.title),
    );
    await R(
      "c.taggedNicks.delete('taggedpal'); window.dggDesktop.prefs.set('notifyMentionsTaggedOnly', false); window.dggDesktop.prefs.set('notifyWhispersTaggedOnly', false); return true",
    );
    await waitFor(() => !settings().notifyMentionsTaggedOnly && !settings().notifyWhispersTaggedOnly, 3000);
    win.show();
    await wait(200);

    await R("window.dggDesktop.prefs.set('notifyMentions', false); return true");
    await waitFor(() => settings().notifyMentions === false, 3000);
    win.hide();
    await wait(200);
    notes.length = 0;
    await sim(`MSG ${JSON.stringify({ ...user('PingerTwo'), timestamp: Date.now(), data: `hey ${me}` })}`);
    await wait(500);
    check(
      '"Notify when mentioned" off: no notification',
      notes.length === 0,
      notes.map((n) => n.title),
    );
    await R("window.dggDesktop.prefs.set('notifyMentions', true); return true");
    await waitFor(() => settings().notifyMentions === true, 3000);
    win.show();
    await wait(300);

    // --- reconnect ------------------------------------------------------------
    // The first guest greeting may already have been trimmed from scrollback.
    // Observe the next connection's frames and track retries independently of the visible log.
    const watchReconnect = async (start) => {
      await R(`
        const source = c.source;
        const priorAttempts = source.attempts;
        const guestLines = () => c.mainWindow.messages.filter(m => m.type === 'STATUS' && /^Connected as Guest/.test(m.message)).length;
        const initialGuestLines = guestLines();
        const retries = [];
        const errors = [];
        let opened = false;
        let guest = false;
        let names = false;
        const unbind = [
          source.on('CONNECTING', () => { opened = guest = names = false; }),
          source.on('OPEN', () => { opened = true; }),
          source.on('CLOSE', (delay) => retries.push(delay)),
          source.on('SOCKETERROR', (message) => errors.push(/^Unexpected server response: (\\d+)$/.exec(message)?.[1] ?? 'transport')),
          source.on('DISPATCH', ({ event, data }) => {
            if (event === 'ME') guest = data === null;
            if (event === 'NAMES') names = true;
            if (event === 'ERR' && data?.description === 'toomanyconnections') errors.push('toomanyconnections');
          }),
        ];
        window.__dggReconnectTest = {
          ready: () => source.attempts > priorAttempts && source.isConnected() && opened && guest && names,
          details: () => ({ attempts: source.attempts - priorAttempts, phase: source.phase, opened, guest, names, retries, errors,
            initialGuestLines, finalGuestLines: guestLines() }),
          stop: () => unbind.forEach(off => off()),
        };`);
      try {
        const started = await start();
        const recovered = started && (await waitFor(() => R('return window.__dggReconnectTest.ready()'), 60000));
        return { started, recovered, ...(await R('return window.__dggReconnectTest.details()')) };
      } finally {
        await R('window.__dggReconnectTest.stop(); delete window.__dggReconnectTest');
      }
    };
    const manualReconnect = await watchReconnect(() => R('c.reconnect(); return true'));
    check('reconnect works', manualReconnect.recovered, manualReconnect);

    // Break the test app's actual websocket so the close travels through main and IPC.
    let closeCode;
    const unexpectedClose = await watchReconnect(() => {
      const ws = ctx.getMainSocket()?.socket;
      if (!manualReconnect.recovered || !ws || ws.readyState !== ws.OPEN) return false;
      ws.once('close', (code) => (closeCode = code));
      ws.terminate();
      return true;
    });
    check(
      'an unexpected transport close reconnects without user input',
      closeCode === 1006 && unexpectedClose.recovered && unexpectedClose.retries.some((delay) => delay > 0),
      { closeCode, ...unexpectedClose },
    );

    // --- cookies reach the websocket -----------------------------------------
    await dggSession().cookies.set({
      url: 'https://www.destiny.gg',
      domain: '.destiny.gg',
      name: 'selftestcookie',
      value: 'abc123',
      secure: true,
      path: '/',
    });
    const cookies = await dggSession().cookies.get({ url: 'https://chat.destiny.gg/ws' });
    check(
      'session cookies apply to chat.destiny.gg',
      cookies.some((c) => c.name === 'selftestcookie'),
      cookies.map((c) => c.name),
    );
    await dggSession().cookies.remove('https://www.destiny.gg', 'selftestcookie');

    // --- power-user chats (Kick, YouTube) ---------------------------------------
    // Off by default. Lines from other chats are injected locally through the
    // real IPC channel; nothing connects to Kick or YouTube, and the key is fake.
    {
      const { Menu } = require('electron');
      const chatSources = () =>
        Menu.getApplicationMenu()
          ?.items.find((i) => i.label === 'View')
          ?.submenu?.items.find((i) => i.label === 'Chat Sources');
      const sendExternal = (m) => wc.send('dgg:external-message', m);
      const inSettings = (sel) => `document.querySelector('[data-menu=settings] ${sel}')`;
      await R("document.querySelector('[data-tool=settings]').click(); return true");
      await wait(300);
      const off = await R(`const s = ${inSettings('.settings-power-user')};
        return { found: !!s, checked: s?.querySelector('input[name=app-powerUser]')?.checked,
          hidden: s?.querySelector('.other-chats')?.hidden,
          multi: document.getElementById('app').classList.contains('chat-multi-source') }`);
      check(
        'power user: off by default, its options hidden, no View › Chat Sources',
        off.found &&
          off.checked === false &&
          off.hidden === true &&
          !off.multi &&
          !chatSources() &&
          settings().externalChats.powerUser === false,
        off,
      );
      const youtubeDefaults = await R(`const prefs = (await c.bridge.prefs.get()).externalChats.youtube;
        return { show: prefs.show, send: prefs.send, hasControls: !!${inSettings('.other-chat[data-source=youtube]')},
          hasCleanup: !!${inSettings('[name=app-remove-youtube-credentials]')} };`);
      check(
        'YouTube chat starts disabled and its setup controls match the compiled desktop build',
        !youtubeDefaults.show &&
          !youtubeDefaults.send &&
          youtubeDefaults.hasControls === youtubeChatCompiled &&
          !youtubeDefaults.hasCleanup,
        youtubeDefaults,
      );
      sendExternal({
        source: 'kick',
        channel: 'destiny',
        id: 'pu-0',
        user: { name: 'KickViewer' },
        text: 'should not show',
      });
      await wait(300);
      check(
        'power user: a Kick line is dropped while the feature is off',
        !(await R("return !!document.querySelector('.chat-lines .msg-external')")),
      );

      await R(`${inSettings('input[name=app-powerUser]')}.click(); return true`);
      await waitFor(() => settings().externalChats.powerUser === true, 3000);
      await R(`${inSettings('input[name=app-kick-show]')}.click(); return true`);
      await waitFor(() => settings().externalChats.kick.show === true, 3000);
      const kickMissing = await waitFor(
        async () =>
          (await R('return await window.dggDesktop.externalChats.status()')).some(
            (st) => st.source === 'kick' && st.state === 'off' && /Add your Kick client ID and secret/.test(st.detail),
          ),
        3000,
      );
      await R(`${inSettings('input[name=app-kick-send]')}.click(); return true`);
      check(
        'power user: “Send messages here” for Kick is saved',
        await waitFor(() => settings().externalChats.kick.send === true, 3000),
      );
      // "My channel" without a Kick sign-in: the channel field hides and the status says to sign in.
      await R(`${inSettings('input[name=app-kick-mode][value=mine]')}.click(); return true`);
      await waitFor(() => settings().externalChats.kick.mode === 'mine', 3000);
      const mineUi = await R(
        `return { hidden: ${inSettings('input[name=app-kick-channel]')}.closest('label').hidden }`,
      );
      await R(`${inSettings('input[name=app-kick-mode][value=channel]')}.click(); return true`);
      await waitFor(() => settings().externalChats.kick.mode === 'channel', 3000);
      const otherUi = await R(
        `return { hidden: ${inSettings('input[name=app-kick-channel]')}.closest('label').hidden }`,
      );
      check(
        'power user: “My channel” hides the channel field; “Another channel” brings it back',
        mineUi.hidden === true && otherUi.hidden === false,
        { mineUi, otherUi },
      );
      // "Start ngrok with DGGr", with a path where no ngrok is: DGGr says so (the real ngrok on
      // this computer is never started by the self-test). A path to another program is refused.
      const fakeNgrok = 'C:/DGGrSelftest/ngrok.exe';
      await R(
        `window.dggDesktop.prefs.setExternalChats({ ...c.externalChats, kick: { ...c.externalChats.kick, ngrokPath: '${fakeNgrok}' } }); return true`,
      );
      await waitFor(() => settings().externalChats.kick.ngrokPath === fakeNgrok, 3000);
      await R(`${inSettings('input[name=app-kick-startNgrok]')}.click(); return true`);
      await waitFor(() => settings().externalChats.kick.startNgrok === true, 3000);
      let ngrokUi = null;
      await waitFor(async () => {
        ngrokUi = await R(`const st = ${inSettings('.ngrok-status')};
          return { pathShown: !${inSettings('input[name=app-kick-ngrokPath]')}.closest('label').hidden,
            path: ${inSettings('input[name=app-kick-ngrokPath]')}.value, state: st.dataset.state, text: st.textContent,
            visible: !st.hidden, main: await window.dggDesktop.externalChats.ngrokStatus() }`);
        return ngrokUi.state === 'error';
      }, 5000);
      await R(`${inSettings('.ngrok-status')}.scrollIntoView({ block: 'center' }); return true`);
      await wait(150);
      await shot(wc, '6b2-power-user-ngrok');
      await R(`const i = ${inSettings('input[name=app-kick-ngrokPath]')}; i.value = 'C:/Windows/notepad.exe';
        i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); return true`);
      await wait(200);
      const ngrokRefused = {
        saved: settings().externalChats.kick.ngrokPath,
        message: await R(
          `return ${inSettings('.other-chat[data-source=kick]')}.textContent.includes('full path to ngrok.exe')`,
        ),
      };
      await R(`${inSettings('input[name=app-kick-startNgrok]')}.click(); return true`);
      await waitFor(() => settings().externalChats.kick.startNgrok === false, 3000);
      const ngrokOff = await R('return await window.dggDesktop.externalChats.ngrokStatus()');
      check(
        'power user: “Start ngrok with DGGr” shows the ngrok field and says when ngrok isn’t there; only a file called ngrok is accepted',
        ngrokUi?.pathShown &&
          ngrokUi.path === fakeNgrok &&
          ngrokUi.visible &&
          /no ngrok at the path/.test(ngrokUi.text) &&
          ngrokUi.main?.state === 'error' &&
          ngrokRefused.saved === fakeNgrok &&
          ngrokRefused.message &&
          ngrokOff?.state === 'off',
        { ngrokUi, ngrokRefused, ngrokOff },
      );
      check(
        'power user: Kick turned on without keys says what’s missing, in Settings too',
        kickMissing &&
          /Add your Kick client ID and secret/.test(
            await R(`return ${inSettings('.other-chat[data-source=kick] .other-chats-connection')}.textContent`),
          ),
      );
      await require('./test-kick-history.cjs')({ R, wc, check, waitFor, win });
      await R(`const i = ${inSettings('input[name=app-kick-channel]')}; i.value = 'https://kick.com/Destiny';
        i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); return true`);
      await waitFor(() => settings().externalChats.kick.channel === 'destiny', 3000);
      await R(`const i = ${inSettings('input[name=app-key-kickClientId]')}; i.value = 'selftest-not-a-real-id';
        [...i.closest('.other-chat').querySelectorAll('button')].find((b) => /^Save/.test(b.textContent)).click(); return true`);
      const keySaved = await waitFor(
        async () =>
          (await R('return (await window.dggDesktop.prefs.get()).externalKeysSaved')).includes('kickClientId'),
        3000,
      );
      const keyFile = path.join(app.getPath('userData'), 'external-keys.json');
      const keyOnDisk = fs.existsSync(keyFile) ? fs.readFileSync(keyFile, 'utf8') : '';
      const keyUi = await R(`const i = ${inSettings('input[name=app-key-kickClientId]')};
        return { value: i.value, placeholder: i.placeholder,
          status: i.closest('.other-chat').querySelector('.other-chats-status').textContent }`);
      check(
        'power user: Settings saves the channel and the key encrypted, and never shows the key again',
        keySaved &&
          keyOnDisk.includes('kickClientId') &&
          !keyOnDisk.includes('selftest-not-a-real-id') &&
          keyUi.value === '' &&
          /^Saved/.test(keyUi.placeholder) &&
          settings().externalChats.kick.channel === 'destiny',
        { keySaved, keyUi },
      );
      check(
        'power user: View › Chat Sources appears with Kick shown',
        !!chatSources()?.submenu?.items.some((i) => i.label === 'Show Kick Chat' && i.checked),
      );
      await R(`${inSettings('.settings-power-user')}.scrollIntoView(); return true`);
      await wait(150);
      await shot(wc, '6b-power-user-settings');
      await R("document.querySelector('[data-tool=settings]').click(); return true");

      const at = Date.now();
      await R(`c.source.dispatchRaw('MSG ' + JSON.stringify({ nick: 'DggViewer', id: 4242, features: [], data: 'hello from destiny.gg', timestamp: ${at} }));
        return true`);
      const kickLine = {
        source: 'kick',
        id: 'pu-1',
        channel: 'report-fixture',
        user: { name: 'KickViewer', color: '#53fc18' },
        text: 'hello from Kick https://example.com <b>not bold</b>',
        timestamp: at + 1,
      };
      sendExternal(kickLine);
      sendExternal(kickLine); // the same message twice: shown once
      sendExternal({ source: 'youtube', id: 'pu-2', user: { name: 'YtViewer' }, text: 'hidden', timestamp: at + 2 });
      await wait(400);
      const openedBeforeChannel = opened.length;
      const shown = await R(`const vis = (el) => !!el && getComputedStyle(el).display !== 'none';
        const ext = [...document.querySelectorAll('.chat-lines .msg-external')];
        const k = ext[0];
        const channel = k?.querySelector('a.kick-channel-link');
        const app = document.getElementById('app');
        app.classList.remove('chat-multi-source');
        const alwaysVisible = !!channel && channel.getClientRects().length > 0 && vis(channel.querySelector('.source-icon-kick'));
        app.classList.add('chat-multi-source');
        channel?.click();
        const d = [...document.querySelectorAll('.chat-lines .msg-user')].pop();
        return { alwaysVisible, href:channel?.href, label:channel?.textContent, accessibleName:channel?.getAttribute('aria-label'),
          noreferrer:channel?.relList.contains('noreferrer'), count: ext.length, source: k?.dataset.source, name: k?.querySelector('.user')?.textContent,
          color: k?.querySelector('.user')?.style.color, html: !!k?.querySelector('.text b'),
          text: k?.querySelector('.text')?.textContent, link: !!k?.querySelector('.text a.externallink'),
          kickIcon: vis(k?.querySelector('.source-icon-kick')), dggIcon: vis(d?.querySelector('.source-icon-dgg')),
          dggBg: d ? getComputedStyle(d.querySelector('.source-icon-dgg')).backgroundImage : '',
          multi: document.getElementById('app').classList.contains('chat-multi-source') }`);
      check(
        'power user: a Kick line shows once, with its icon, name colour and text as text; YouTube stays hidden',
        shown.count === 1 &&
          shown.source === 'kick' &&
          shown.name === 'KickViewer' &&
          shown.color === 'rgb(83, 252, 24)' &&
          !shown.html &&
          shown.text.includes('<b>not bold</b>') &&
          shown.link &&
          shown.kickIcon &&
          shown.alwaysVisible &&
          shown.href === 'https://kick.com/report-fixture' &&
          shown.label === 'report-fixture' &&
          shown.accessibleName?.includes('Kick') &&
          shown.accessibleName?.includes('report-fixture') &&
          shown.noreferrer &&
          (await waitFor(() => opened.slice(openedBeforeChannel).includes('https://kick.com/report-fixture'), 3000)) &&
          shown.multi,
        shown,
      );
      const beforeKickReport = opened.length;
      const usedReport = await R(`const row = c.mainWindow.messages.find(m => m.md5 === 'kick:pu-1').el;
        const actions = c.menus.get('message-actions'), profile = c.menus.get('user-info');
        const context = (selector) => row.querySelector(selector).dispatchEvent(new MouseEvent('contextmenu',
          { bubbles: true, cancelable: true, button: 2, clientX: 45, clientY: 45 }));
        const choices = () => [...actions.body.querySelectorAll('button')].filter(el => el.getClientRects().length);
        const noInlineActions = !row.querySelector('button,.kick-report-link') && !/Report|Mute in DGGr/.test(row.textContent);
        const nativeSourceLink = context('.kick-channel-link') && !actions.visible;
        context('.user');
        const sender = actions.visible && !profile.visible && choices().map(el => el.textContent).join() === 'Report on Kick';
        actions.hide();
        context('.text');
        const report = choices().find(el => el.textContent === 'Report on Kick');
        const body = actions.visible && !profile.visible && choices().length === 1;
        report?.click();
        return { guest: !c.authenticated, noInlineActions, nativeSourceLink, sender, body };`);
      check(
        'Kick attribution keeps its link menu and the message has no inline Report or Mute',
        usedReport.nativeSourceLink && usedReport.noInlineActions,
        usedReport,
      );
      check(
        'right-clicking an unidentified Kick sender or the message offers only Report on Kick',
        usedReport.sender && usedReport.body,
        usedReport,
      );
      check(
        'a guest can open the originating Kick channel to report a message there',
        usedReport.guest &&
          usedReport.body &&
          (await waitFor(() => opened.length > beforeKickReport, 3000)) &&
          opened.slice(beforeKickReport).join() === 'https://kick.com/report-fixture',
      );
      check(
        'missing or malformed Kick origins never link to the sender or the current channel',
        await R(`
        const msg = ${JSON.stringify(kickLine)};
        for (const [i, channel] of [undefined, '../another', 'https://elsewhere.test/redirect'].entries()) {
          const id = 'kick-report-invalid-' + i;
          if (c.addExternalMessage({ ...msg, id, channel }) || c.mainWindow.messages.some(m => m.md5 === 'kick:' + id)) return false;
        }
        return true;`),
      );
      check(
        'power user: destiny.gg lines get the destiny.gg icon while two chats are on',
        shown.dggIcon && /destiny\.gg\/favicon\.ico/.test(shown.dggBg),
        shown.dggBg,
      );
      // Kick emotes: the words Kick marked show Kick's image (from files.kick.com), as their name
      // in text; a marked word with a bad id, or a word that's only text, stays text.
      sendExternal({
        source: 'kick',
        channel: 'destiny',
        id: 'pu-emotes',
        user: { name: 'KickViewer', color: '#53fc18' },
        text: 'nice KEKW KEKW Evil KEKWNOT',
        timestamp: at + 2,
        emotes: [
          { name: 'KEKW', id: '37226' },
          { name: 'Evil', id: '../x' },
        ],
      });
      let emoteLine = null;
      await waitFor(async () => {
        const r = await R(`const line = [...document.querySelectorAll('.chat-lines .msg-external')].pop();
          const imgs = [...line.querySelectorAll('img.kick-emote')];
          return { count: imgs.length, src: imgs[0]?.getAttribute('src'), alt: imgs[0]?.alt,
            loaded: imgs.every((i) => i.complete && i.naturalWidth > 0), height: imgs[0]?.getBoundingClientRect().height,
            text: line.querySelector('.text').textContent, noDggEmote: !line.querySelector('.emote') }`);
        emoteLine = r;
        return r.count === 2 && r.loaded;
      }, 8000);
      check(
        'power user: Kick emotes show as Kick’s images; other words and bad ids stay text',
        !!emoteLine &&
          emoteLine.count === 2 &&
          emoteLine.loaded &&
          emoteLine.src === 'https://files.kick.com/emotes/37226/fullsize' &&
          emoteLine.alt === 'KEKW' &&
          emoteLine.height > 16 &&
          emoteLine.height <= 32 &&
          /Evil KEKWNOT/.test(emoteLine.text) &&
          emoteLine.noDggEmote,
        emoteLine,
      );
      if (youtubeChatCompiled) {
        await R(
          `window.dggDesktop.prefs.setExternalChats({ ...c.externalChats, youtube: { ...c.externalChats.youtube, show: true } }); return true`,
        );
        await waitFor(() => settings().externalChats.youtube.show === true, 3000);
        await wait(200);
        sendExternal({
          source: 'youtube',
          id: 'pu-3',
          user: { name: 'YtViewer' },
          text: 'hello from YouTube',
          timestamp: at + 3,
        });
        await wait(300);
        check(
          'power user: YouTube lines show once YouTube is turned on',
          await R(
            "const y = document.querySelector('.chat-lines .msg-source-youtube'); return !!y && getComputedStyle(y.querySelector('.source-icon-youtube')).display !== 'none'",
          ),
        );
        // Run the real reader against synthetic discovery and chat pages, then a rejected fixture key.
        check(
          'power user: a fake YouTube key is saved',
          await R("return await window.dggDesktop.externalChats.setKey('youtubeApiKey', 'selftest-not-a-real-key')"),
        );
        await R(`c.bridge.prefs.setExternalChats({ ...c.externalChats, youtube: { ...c.externalChats.youtube,
        show: true, stream: '${youtubeBuild.VIDEO}', pollSeconds: 30 } });`);
        const readLocalChat = await waitFor(
          () =>
            R(`return c.mainWindow.messages.some(m =>
        m.md5 === 'youtube:from-api' && m.message === 'from the local chat API');`),
          5000,
        );
        check(
          'source build discovers a live chat and displays its API message using a key only in the header',
          readLocalChat &&
            ['/youtube/v3/videos', '/youtube/v3/liveChat/messages'].every((path) =>
              googleCalls.some(
                (req) =>
                  req.host === 'www.googleapis.com' &&
                  req.path === path &&
                  req.method === 'GET' &&
                  req.fakeKeyHeader &&
                  !req.keyInUrl,
              ),
            ),
          googleCalls,
        );
        await R(
          `window.dggDesktop.prefs.setExternalChats({ ...c.externalChats, youtube: { ...c.externalChats.youtube, show: true, stream: 'dQw4w9WgXcQ', pollSeconds: 30 } }); return true`,
        );
        const refused = await waitFor(
          async () =>
            (await R('return await window.dggDesktop.externalChats.status()')).some(
              (st) => st.source === 'youtube' && st.state === 'error' && /API key/.test(st.detail),
            ),
          20000,
        );
        const refusedUi =
          await R(`const chatLine = c.mainWindow.messages.some((m) => /^YouTube chat: Google didn’t accept your YouTube API key/.test(m.message));
        document.querySelector('[data-tool=settings]').click();
        await new Promise((r) => setTimeout(r, 300));
        const el = document.querySelector('[data-menu=settings] .other-chat[data-source=youtube] .other-chats-connection');
        const poll = document.querySelector('[data-menu=settings] select[name=app-youtube-poll]')?.value;
        const out = { chatLine, state: el?.dataset.state, text: el?.textContent, poll };
        document.querySelector('[data-tool=settings]').click();
        return out;`);
        check(
          'power user: YouTube with a rejected key reports it in Settings and the chat, and stops',
          refused &&
            apiFixtures.googleRejections > 0 &&
            refusedUi.chatLine &&
            refusedUi.state === 'error' &&
            /API key/.test(refusedUi.text) &&
            refusedUi.poll === '30',
          refusedUi,
        );
      } else {
        await youtubeBuild.checkReleaseIpc(R, check, opened, googleCalls);
        // Replay the preferences and message an older renderer would have accepted.
        const stale = await R(`const prefs = await c.bridge.prefs.get();
          c.applyAppPrefs({ ...prefs, externalChats: { ...prefs.externalChats, powerUser: true, sendTarget: 'youtube',
            youtube: { ...prefs.externalChats.youtube, show: true, send: true } }, externalAccounts: { youtube: 'Fixture' } });
          try {
            const added = c.addExternalMessage({ source:'youtube', id:'stale-only', user:{ name:'Fixture' }, text:'stale-build fixture', timestamp:Date.now() });
            return { ignored: !added && !c.mainWindow.messages.some(m => m.md5 === 'youtube:stale-only'), target:c.sendTarget() };
          } finally { c.applyAppPrefs(prefs); }`);
        check(
          'stale YouTube preferences and account cannot select the source or display an incoming message',
          stale.ignored &&
            stale.target !== 'youtube' &&
            !chatSources()?.submenu?.items.some((i) => /YouTube/i.test(i.label)),
          stale,
        );
      }
      await shot(wc, '6c-power-user-lines');
      // The real Kick reader with a local rejection for the fake app keys.
      // The local webhook listener is up meanwhile and refuses an unsigned delivery.
      check(
        'power user: a fake Kick client secret is saved',
        await R(
          "return await window.dggDesktop.externalChats.setKey('kickClientSecret', 'selftest-not-a-real-secret')",
        ),
      );
      const kickRefused = await waitFor(
        async () =>
          (await R('return await window.dggDesktop.externalChats.status()')).some(
            (st) => st.source === 'kick' && st.state === 'error' && /client ID or secret/.test(st.detail),
          ),
        30000,
      );
      const webhookPort = kickWebhookPort();
      const unsigned = await new Promise((resolve) => {
        // Only probe the listener owned by this test instance.
        if (webhookPort === null) return resolve(null);
        const req = require('node:http').request(
          {
            host: '127.0.0.1',
            port: webhookPort,
            method: 'POST',
            path: '/',
            headers: { 'Kick-Event-Type': 'chat.message.sent' },
          },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          },
        );
        req.on('error', (e) => resolve(e.code));
        req.end(
          JSON.stringify({
            message_id: 'x',
            content: 'forged',
            sender: { username: 'x' },
            broadcaster: { user_id: 1 },
          }),
        );
      });
      await wait(200);
      check(
        'power user: Kick with refused keys reports it in the chat; the listener refuses unsigned deliveries',
        kickRefused &&
          apiFixtures.kickRejections > 0 &&
          unsigned === 401 &&
          (await R(
            'return c.mainWindow.messages.some((m) => /^Kick chat: Kick didn’t accept your client ID or secret/.test(m.message))',
          )) &&
          !(await R("return c.mainWindow.messages.some((m) => m.message === 'forged')")),
        {
          kickRefused,
          webhookPort,
          unsigned,
          kickStatus: (await R('return await window.dggDesktop.externalChats.status()')).find(
            (st) => st.source === 'kick',
          ),
        },
      );
      // Kick sign-in, up to the browser: DGGr opens Kick's page (captured here, not opened) and
      // listens on 127.0.0.1:47821. This test plays the browser and answers "cancelled":
      // nothing is sent to Kick, and no one signs in.
      const signInOpened = opened.length;
      await R(`document.querySelector('[data-tool=settings]').click();
        await new Promise((r) => setTimeout(r, 300));
        ${inSettings('button[name=app-kick-sign]')}.click(); return true`);
      await waitFor(() => opened.length > signInOpened, 5000);
      const authorize = opened.slice(signInOpened).find((u) => u.startsWith('https://id.kick.com/oauth/authorize'));
      const authParams = authorize ? new URL(authorize).searchParams : new URLSearchParams();
      const cancelled = await new Promise((resolve) => {
        require('node:http')
          .get(
            `http://127.0.0.1:47821/callback?error=access_denied&state=${encodeURIComponent(authParams.get('state') ?? '')}`,
            (res) => {
              res.resume();
              resolve(res.statusCode);
            },
          )
          .on('error', (e) => resolve(e.code));
      });
      await wait(300);
      const signInUi = await R(`const k = ${inSettings('.other-chat[data-source=kick]')};
        return { status: k.querySelector('.other-chats-status').textContent, account: k.querySelector('.other-chats-account').textContent,
          button: k.querySelector('button[name=app-kick-sign]').textContent };`);
      check(
        'power user: Kick sign-in opens Kick’s page in the browser with PKCE, and a cancelled sign-in is reported',
        !!authorize &&
          authParams.get('redirect_uri') === 'http://localhost:47821/callback' &&
          authParams.get('code_challenge_method') === 'S256' &&
          (authParams.get('scope') ?? '').includes('chat:write') &&
          !(authParams.get('scope') ?? '').split(' ').includes('events:subscribe') &&
          cancelled === 200 &&
          /cancelled/.test(signInUi.status) &&
          /Not signed in/.test(signInUi.account) &&
          signInUi.button === 'Sign in to Kick',
        { authorize: (authorize ?? '').slice(0, 60), cancelled, signInUi },
      );

      // Cancelling a sign-in that waits for the browser: the button turns into "Cancel sign-in",
      // and clicking it stops the wait and frees the port at once.
      await R(`${inSettings('button[name=app-kick-sign]')}.click(); return true`);
      const waiting = await waitFor(
        () => R(`return ${inSettings('button[name=app-kick-sign]')}.textContent === 'Cancel sign-in'`),
        5000,
      );
      await R(`${inSettings('button[name=app-kick-sign]')}.click(); return true`);
      await wait(400);
      const afterCancel = await R(`const k = ${inSettings('.other-chat[data-source=kick]')};
        return { status: k.querySelector('.other-chats-status').textContent, button: k.querySelector('button[name=app-kick-sign]').textContent };`);
      const portFree = await new Promise((resolve) => {
        require('node:http')
          .get('http://127.0.0.1:47821/callback', (res) => {
            res.resume();
            resolve(false);
          })
          .on('error', () => resolve(true));
      });
      check(
        'power user: Cancel sign-in stops waiting for the browser and frees the port',
        waiting && /cancelled/.test(afterCancel.status) && afterCancel.button === 'Sign in to Kick' && portFree,
        { waiting, afterCancel, portFree },
      );
      // Deliberately overlap the IPC calls while the first sign-in is reading its encrypted keys.
      const overlappingSignIns = await R(`const api = window.dggDesktop.externalChats;
        const attempts = Promise.all([api.signIn('kick'), api.signIn('kick'), api.cancelSignIn()]);
        try {
          return await Promise.race([attempts, new Promise(resolve => setTimeout(() => resolve([]), 5000))]);
        } finally {
          await api.cancelSignIn();
        }`);
      check(
        'power user: simultaneous sign-ins reserve one browser flow and can be cancelled immediately',
        /cancelled/i.test(overlappingSignIns[0]?.error) &&
          /still waiting for your browser/i.test(overlappingSignIns[1]?.error) &&
          overlappingSignIns[2] === true,
      );
      await require('./test-kick-authorization.cjs')({ R, opened, check, waitFor, apiFixtures });
      await R("document.querySelector('[data-tool=settings]').click(); return true");

      // Sending, with a signed-in state simulated in the page and a stub that records what
      // would be sent (rule 11: nothing reaches Kick, YouTube or destiny.gg).
      const sendUi = await R(`const sent = [];
        const realBridge = c.bridge;
        // Saving the target would make the main process send back the real (signed-out) prefs.
        const moderated = [];
        let targetWrites = 0;
        c.bridge = { ...realBridge, prefs: { ...realBridge.prefs, setExternalChats: () => { targetWrites++; } }, externalChats: { ...realBridge.externalChats,
          moderate: async (source, line) => { moderated.push([source, line]); return { ok: true, info: 'Banned troll on Kick.' }; },
          send: async (source, text) => { sent.push([source, text]); return { ok: true, message: { source, channel: 'destiny', id: 'sent-' + sent.length, user: { name: 'Me', color: null }, text, timestamp: Date.now() } }; } } };
        const prefs = await realBridge.prefs.get();
        const shownPrefs = { ...prefs, externalChats: { ...prefs.externalChats, powerUser: true,
          kick: { ...prefs.externalChats.kick, show: true, send: true }, sendTarget: 'dgg' }, externalAccounts: { kick: 'Me' } };
        c.applyAppPrefs(shownPrefs);
        const button = document.querySelector('#chat-input-wrap .send-target');
        const before = { visible: !button.hidden, target: button.dataset.target };
        const key = (shift) => document.dispatchEvent(new KeyboardEvent('keydown', { key: shift ? '>' : '.', code: 'Period', ctrlKey: true, shiftKey: shift, bubbles: true, cancelable: true }));
        key(false);
        const afterNext = c.sendTarget();
        const cleared = c.send('hello kick');
        await new Promise((r) => setTimeout(r, 100));
        const echo = c.mainWindow.messages.find((m) => m.md5 === 'kick:sent-1');
        const commandRefused = c.send('/me waves') === true && sent.length === 2;
        const blocked = c.send('/help') === false;
        const blockedHint = String(c.mainWindow.messages.at(-1)?.message ?? '');
        // Kick moderation commands go to Kick (stubbed); the main process itself refuses without a Kick sign-in.
        const modSent = c.send('/ban troll spam') === true;
        await new Promise((r) => setTimeout(r, 50));
        // Live chat lines can arrive after this mocked moderation response.
        const modInfo = String(c.mainWindow.messages.findLast((m) =>
          m.type === 'INFO' && m.message.startsWith('Kick: Banned troll'))?.message ?? '');
        const mainRefuses = await realBridge.externalChats.moderate('kick', '/ban troll');
        const youtubeModeration = {};
        if (${youtubeChatCompiled}) {
        c.applyAppPrefs({ ...shownPrefs, externalChats: { ...shownPrefs.externalChats, sendTarget: 'youtube',
          youtube: { ...prefs.externalChats.youtube, show: true, send: true } }, externalAccounts: { kick: 'Me', youtube: 'Me' } });
        const ytTarget = c.sendTarget();
        const ytSent = c.send('/timeout Some Viewer 60') === true;
        await new Promise((r) => setTimeout(r, 50));
        const ytBlocked = c.send('/help') === false;
        const ytHint = String(c.mainWindow.messages.at(-1)?.message ?? '');
        const ytMainRefuses = await realBridge.externalChats.moderate('youtube', '/ban Some Viewer');
        Object.assign(youtubeModeration, { ytTarget, ytSent, ytBlocked, ytHint, ytMainRefuses });
        }
        c.applyAppPrefs({ ...shownPrefs, externalChats: { ...shownPrefs.externalChats, sendTarget: 'kick' } });
        const moderation = { modSent, moderated, modInfo, blockedHint, mainRefuses, ...youtubeModeration, backTo: c.sendTarget() };
        key(true);
        const afterAll = { target: c.sendTarget(), icon: document.querySelector('#chat-input-wrap .send-target img')?.getAttribute('src') };
        // A Kick-only delivery of an “All” send has the same Kick attribution as a direct send.
        c.send('hello all');
        await new Promise((r) => setTimeout(r, 100));
        const allFirst = c.mainWindow.messages.find((m) => m.md5 === 'kick:sent-3');
        const readBack = c.addExternalMessage({ source: 'kick', channel: 'destiny', id: 'sent-3', user: { name: 'Me' }, text: 'hello all', timestamp: Date.now() });
        // With destiny.gg also signed in, both deliveries have their own entries.
        const realSend = c.source.send, realConnected = c.source.isConnected;
        c.source.send = () => true;
        c.source.isConnected = () => true;
        c.setUser({ nick: 'AllTester', id: 999907 });
        let allDgg, kickCopy, whisper;
        const realInbox = c.api.inbox;
        try {
          c.send('hello everyone');
          await new Promise((r) => setTimeout(r, 100));
          allDgg = c.mainWindow.messages.filter((m) => m.message === 'hello everyone');
          kickCopy = c.addExternalMessage({ source: 'kick', channel: 'destiny', id: 'sent-4', user: { name: 'Me' }, text: 'hello everyone', timestamp: Date.now() });
          const frames = [];
          c.source.send = (event, data) => { frames.push({ event, ...data }); return true; };
          c.api.inbox = async () => [];
          const writesBefore = targetWrites, externalBefore = sent.length;
          c.send('/open Main');
          const tab = c.getActiveWindow();
          const selectorHidden = () => button.hidden && !button.parentElement.classList.contains('has-send-target');
          const privateTab = tab !== c.mainWindow && tab.name === 'main' && selectorHidden() && c.sendTarget() === 'dgg';
          const keysIgnored = key(false) && key(true);
          button.click();
          c.sendToNextChat();
          c.toggleSendToAll();
          c.send('hello everyone');
          const localWhisper = tab.messages.some((m) => m.message === 'hello everyone' && !m.allChats);
          c.windowToFront(c.mainWindow.name);
          const publicRestored = !button.hidden && button.dataset.target === 'all';
          c.windowToFront(tab.name);
          const returnTarget = ${youtubeChatCompiled} ? 'youtube' : 'kick';
          c.applyAppPrefs({ ...shownPrefs, externalChats: { ...shownPrefs.externalChats, sendTarget: returnTarget,
            youtube: { ...shownPrefs.externalChats.youtube, show: true, send: true } }, externalAccounts: { kick: 'Me', youtube: 'Me' } });
          const hiddenAfterPrefs = selectorHidden() && c.sendTarget() === 'dgg';
          c.send('/exit');
          whisper = { privateTab, keysIgnored, localWhisper, publicRestored, hiddenAfterPrefs,
            returnedToTarget: c.getActiveWindow() === c.mainWindow && !button.hidden && button.dataset.target === returnTarget,
            sameWrites: writesBefore === targetWrites, sameExternal: sent.length === externalBefore, frames };
          c.applyAppPrefs({ ...shownPrefs, externalChats: { ...shownPrefs.externalChats, sendTarget: 'all' } });
        } finally {
          c.api.inbox = realInbox;
          c.source.send = realSend;
          c.source.isConnected = realConnected;
          c.setUser(null);
        }
        const merged = {
          firstAll: allFirst?.el.querySelector('a.kick-channel-link')?.href === 'https://kick.com/destiny',
          readBackHidden: readBack === false,
          dggLines: allDgg.filter(m => m.type === 'USER' && m.allChats && m.el.querySelector('img.source-icon-all')).length,
          kickLines: allDgg.filter(m => m.md5 === 'kick:sent-4' && m.el.querySelector('a.kick-channel-link')?.href === 'https://kick.com/destiny').length,
          kickCopyHidden: kickCopy === false && ![...c.mergedExternal].some(id => id.startsWith('kick:')),
          sentToKick: sent.map((x) => x[1]),
        };
        key(true);
        const back = c.sendTarget();
        c.bridge = realBridge;
        c.applyAppPrefs(prefs);
        return { moderation, merged, whisper, before, afterNext, cleared, sent, echo: echo && { type: echo.type, own: echo.isown, text: echo.message },
          commandRefused, blocked, afterAll, back, hiddenAgain: document.querySelector('#chat-input-wrap .send-target').hidden };`);
      await R('return true');
      check(
        'power user: /ban, /timeout and /unban go to Kick or YouTube while sending there; other commands are refused with the user’s shortcut and the Kick commands',
        sendUi.moderation.modSent &&
          JSON.stringify(sendUi.moderation.moderated) ===
            JSON.stringify(
              youtubeChatCompiled
                ? [
                    ['kick', '/ban troll spam'],
                    ['youtube', '/timeout Some Viewer 60'],
                  ]
                : [['kick', '/ban troll spam']],
            ) &&
          (!youtubeChatCompiled ||
            (sendUi.moderation.ytTarget === 'youtube' &&
              sendUi.moderation.ytSent &&
              sendUi.moderation.ytBlocked &&
              /\/timeout <user> <seconds>/.test(sendUi.moderation.ytHint) &&
              sendUi.moderation.ytMainRefuses?.ok === false)) &&
          sendUi.moderation.backTo === 'kick' &&
          /Kick: Banned troll/.test(sendUi.moderation.modInfo) &&
          /Ctrl\+\./.test(sendUi.moderation.blockedHint) &&
          /\/timeout <user> <minutes>/.test(sendUi.moderation.blockedHint) &&
          sendUi.moderation.mainRefuses?.ok === false &&
          /off|Sign in/.test(sendUi.moderation.mainRefuses?.error ?? ''),
        sendUi.moderation,
      );
      check(
        'power user: the target icon, Ctrl+. and Ctrl+Shift+. pick where messages go; Kick gets plain lines, commands stay on destiny.gg; “All” keeps the Kick post separately attributed',
        sendUi.before.visible &&
          sendUi.before.target === 'dgg' &&
          sendUi.afterNext === 'kick' &&
          sendUi.cleared === true &&
          sendUi.sent[0]?.[0] === 'kick' &&
          sendUi.sent[0]?.[1] === 'hello kick' &&
          sendUi.echo?.type === 'EXTERNAL' &&
          sendUi.echo?.own === true &&
          sendUi.sent[1]?.[1] === 'waves' &&
          sendUi.blocked &&
          sendUi.afterAll.target === 'all' &&
          sendUi.afterAll.icon === 'assets/icon.png' &&
          sendUi.back === 'kick' &&
          sendUi.merged.firstAll &&
          sendUi.merged.readBackHidden &&
          sendUi.merged.dggLines === 1 &&
          sendUi.merged.kickLines === 1 &&
          sendUi.merged.kickCopyHidden &&
          sendUi.merged.sentToKick.includes('hello everyone') &&
          sendUi.hiddenAgain,
        sendUi,
      );
      const whisper = sendUi.whisper;
      check(
        'a whisper to Main uses only destiny.gg and restores the public target on return',
        whisper.privateTab &&
          whisper.keysIgnored &&
          whisper.localWhisper &&
          whisper.sameWrites &&
          whisper.sameExternal &&
          whisper.publicRestored &&
          whisper.hiddenAfterPrefs &&
          whisper.returnedToTarget &&
          whisper.frames.length === 1 &&
          whisper.frames[0].event === 'PRIVMSG' &&
          whisper.frames[0].nick === 'main' &&
          whisper.frames[0].data === 'hello everyone',
        whisper,
      );
      // A look at the icon while sending to Kick (signed-in state simulated again, nothing sent).
      await R(`const prefs = await c.bridge.prefs.get();
        window.__realPrefs = prefs;
        const real = c.bridge;
        c.bridge = { ...real, prefs: { ...real.prefs, setExternalChats: () => {} } };
        c.applyAppPrefs({ ...prefs, externalChats: { ...prefs.externalChats, powerUser: true,
          kick: { ...prefs.externalChats.kick, show: true, send: true }, sendTarget: 'kick' }, externalAccounts: { kick: 'Me' } });
        c.input.setValue('hello Kick');
        c.bridge = real;
        return true`);
      await wait(200);
      await shot(wc, '6g-power-user-send-target');
      await R("c.input.setValue(''); c.applyAppPrefs(window.__realPrefs); return true");
      // Changing a shortcut: press new keys; DGGr's own zoom keys are refused; Reset goes back.
      const recorded = await R(`document.querySelector('[data-tool=settings]').click();
        await new Promise((r) => setTimeout(r, 300));
        const q = (sel) => document.querySelector('[data-menu=settings] ' + sel);
        const press = (init) => window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
        q('button[name=app-shortcut-nextChat]').click();
        const waiting = q('[data-shortcut=nextChat] .shortcut-keys').textContent;
        press({ key: 'Control', code: 'ControlLeft', ctrlKey: true });
        press({ key: 'k', code: 'KeyK', ctrlKey: true, altKey: true });
        await new Promise((r) => setTimeout(r, 300));
        const saved = { label: q('[data-shortcut=nextChat] .shortcut-keys').textContent, status: q('.other-chat-shortcuts .other-chats-status').textContent };
        q('button[name=app-shortcut-allChats]').click();
        press({ key: '=', code: 'Equal', ctrlKey: true });
        await new Promise((r) => setTimeout(r, 300));
        const refused = q('.other-chat-shortcuts .other-chats-status').textContent;
        return { waiting, saved, refused };`);
      await waitFor(() => settings().externalChats.shortcuts.nextChat === 'Ctrl+Alt+KeyK', 3000);
      const nextItem = chatSources()?.submenu?.items.find((i) => i.label === 'Send to the Next Chat');
      check(
        'power user: a shortcut can be changed by pressing keys; zoom keys are refused; the menu shows it',
        recorded.waiting === '…' &&
          recorded.saved.label === 'Ctrl+Alt+K' &&
          /Saved: Ctrl\+Alt\+K/.test(recorded.saved.status) &&
          /already uses Ctrl\+=/.test(recorded.refused) &&
          settings().externalChats.shortcuts.allChats === 'Ctrl+Shift+Period' &&
          nextItem?.accelerator === 'CmdOrCtrl+Alt+K',
        { recorded, accelerator: nextItem?.accelerator },
      );
      await R(`document.querySelector('[data-menu=settings] button[name=app-shortcut-nextChat-reset]').click();
        document.querySelector('[data-tool=settings]').click(); return true`);
      await waitFor(() => settings().externalChats.shortcuts.nextChat === 'Ctrl+Period', 3000);
      check(
        'power user: View › Chat Sources lists sending and the shortcuts',
        !!chatSources()?.submenu?.items.some((i) => /^Send Messages to Kick/.test(i.label)) &&
          !!chatSources()?.submenu?.items.some((i) => i.label === 'Send to the Next Chat'),
      );

      await R(`document.querySelector('[data-tool=settings]').click();
        await new Promise((r) => setTimeout(r, 300));
        document.querySelector('[data-menu=settings] .other-chat[data-source=${youtubeChatCompiled ? 'youtube' : 'kick'}]').scrollIntoView();
        return true`);
      await wait(200);
      if (youtubeChatCompiled) await shot(wc, '6d-power-user-youtube');

      // The setup guides: folded at first; their buttons open the pages in the
      // browser, and Kick's redirect URL can be copied.
      const openedBefore = opened.length;
      // The clipboard only accepts writes from the focused page, as when the user clicks.
      win.show();
      win.focus();
      wc.focus();
      await wait(200);
      const guides = await R(`const g = [...document.querySelectorAll('[data-menu=settings] .other-chat-guide')];
        const folded = g.every((d) => !d.open);
        g.forEach((d) => (d.open = true));
        const kick = g.find((d) => d.closest('[data-source=kick]'));
        kick.scrollIntoView();
        kick.querySelector('.guide-copy button').click();
        [...document.querySelectorAll('[data-menu=settings] .other-chat-guide button.btn-link')].forEach((b) => b.click());
        await new Promise((r) => setTimeout(r, 300));
        return { count: g.length, folded, steps: g.map((d) => d.querySelectorAll('li').length),
          redirect: kick.querySelector('.guide-copy code')?.textContent,
          button: kick.querySelector('.guide-copy button')?.textContent,
          youtubeText: g.find((d) => d.closest('[data-source=youtube]'))?.textContent ?? '',
          keepSafe: g.filter((d) => /Keep your keys: .*somewhere safe/.test(d.querySelector(':scope > .guide-keep-safe')?.textContent ?? '')).length };`);
      await wait(200);
      await shot(wc, '6e-power-user-guide');
      await R(
        "document.querySelector('[data-menu=settings] .other-chat[data-source=kick] .guide-extra').scrollIntoView({ block: 'end' }); return true",
      );
      await wait(150);
      await shot(wc, '6f-power-user-kick-tunnel');
      const guideLinks = opened.slice(openedBefore);
      // Electron's clipboard.readText() returns a Promise in this version.
      const clip = await require('electron').clipboard.readText();
      check(
        'power user: setup guides start folded, open their pages in the browser, copy the redirect URL, say which Google data type to pick and how to add yourself as a test user, and tell users to keep their keys safe',
        guides.count === (youtubeChatCompiled ? 2 : 1) &&
          guides.folded &&
          guides.steps[0] >= 6 &&
          guides.redirect === 'http://localhost:47821/callback' &&
          clip === 'http://localhost:47821/callback' &&
          guideLinks.includes('https://kick.com/settings/developer') &&
          (youtubeChatCompiled
            ? guides.steps[1] >= 5 &&
              /API key\. If Google asks .*Public data/.test(guides.youtubeText) &&
              /Desktop app\. If Google asks .*User data/.test(guides.youtubeText) &&
              guideLinks.includes('https://console.cloud.google.com/apis/library/youtube.googleapis.com') &&
              guideLinks.includes('https://console.cloud.google.com/auth/audience') &&
              /Test users.*Add users/.test(guides.youtubeText)
            : !guides.youtubeText && !guideLinks.some((url) => url.startsWith('https://console.cloud.google.com/'))) &&
          guides.keepSafe === guides.count,
        { guides: { ...guides, youtubeText: guides.youtubeText.slice(0, 120) }, clip, links: guideLinks.length },
      );
      await R("document.querySelector('[data-tool=settings]').click(); return true");

      await R(`window.dggDesktop.prefs.setExternalChats({ ...c.externalChats, powerUser: false }); return true`);
      await waitFor(() => settings().externalChats.powerUser === false, 3000);
      await wait(200);
      check(
        'power user: turning it off hides the source icons and View › Chat Sources',
        !chatSources() &&
          (await R(
            "return !document.getElementById('app').classList.contains('chat-multi-source') && getComputedStyle(document.querySelector('.chat-lines .msg-user .source-icon-dgg')).display === 'none'",
          )),
      );
      await R("return await window.dggDesktop.externalChats.removeKeys('youtube')");
      const removed = await R("return await window.dggDesktop.externalChats.removeKeys('kick')");
      const left = await R('return (await window.dggDesktop.prefs.get()).externalKeysSaved');
      check('power user: Remove keys deletes them', removed && left.length === 0, left);
      await R(
        `window.dggDesktop.prefs.setExternalChats({ powerUser: false, kick: { show: false, send: false, mode: 'channel', channel: '' }, youtube: { show: false, send: false, mode: 'stream', stream: '', pollSeconds: 10 } }); return true`,
      );
    }

    // --- login windows ----------------------------------------------------------
    openLoginWindow();
    const lw = getLoginWindow();
    await waitFor(() => lw.webContents.getURL().includes('/login'), 20000);
    await waitFor(
      () => lw.webContents.executeJavaScript("document.querySelectorAll('button[name=authProvider]').length > 0"),
      20000,
    );
    const login = await lw.webContents.executeJavaScript(
      "({ providers: [...new Set([...document.querySelectorAll('button[name=authProvider]')].map(b => b.value))], remember: [...document.querySelectorAll('input[name=rememberme]')].map(c => c.checked) })",
    );
    check('login window shows dgg sign-in options', login.providers.length >= 5, login.providers);
    await waitFor(
      async () =>
        await lw.webContents.executeJavaScript(
          "[...document.querySelectorAll('input[name=rememberme]')].every(c => c.checked)",
        ),
      5000,
    );
    check(
      '"Remember me" pre-ticked',
      await lw.webContents.executeJavaScript(
        "[...document.querySelectorAll('input[name=rememberme]')].every(c => c.checked)",
      ),
    );
    const prompts = [];
    hooks.messageBox = async (_w, opts) => {
      prompts.push(opts.message);
      return { response: 1, checkboxChecked: false };
    };
    await lw.webContents.executeJavaScript(
      "document.querySelector('button[name=authProvider][value=twitch]').click(); true",
    );
    await waitFor(() => /twitch\.tv/.test(lw.webContents.getURL()), 20000);
    check(
      'OAuth provider page stays inside the login window',
      /twitch\.tv/.test(lw.webContents.getURL()) && loginFlow.get(lw.webContents.id) === true,
      new URL(lw.webContents.getURL()).hostname,
    );
    await waitFor(() => prompts.length > 0, 5000);
    check(
      'choosing Twitch offers the session-cookie dialog',
      prompts.length === 1 && /Twitch usually refuses/.test(prompts[0]),
      prompts,
    );
    await shot(lw.webContents, '6-login');
    lw.close();

    // The DGG form, a provider redirect, a popup and a subframe must all restart Google sign-in
    // at a fresh DGG URL. The OS browser is stubbed; no test signs in or receives a browser session.
    const googlePage = 'https://accounts.google.com/o/oauth2/v2/auth?state=dggr-fixture';
    const savedBeforeGoogle = await R('return await window.dggDesktop.auth.savedLogin()');
    let embeddedGoogleRequests = 0;
    const googleSession = dggSession();
    googleSession.webRequest.onSendHeaders({ urls: ['https://accounts.google.com/*'] }, () => embeddedGoogleRequests++);
    const redirectServer = require('node:http').createServer((_request, response) => {
      response.writeHead(302, { Location: googlePage }).end();
    });
    try {
      await new Promise((resolve, reject) => {
        redirectServer.once('error', reject);
        redirectServer.listen(0, '127.0.0.1', resolve);
      });
      const exerciseGoogle = async (label, action) => {
        await waitFor(() => !getLoginWindow(), 5000);
        openLoginWindow();
        const win = getLoginWindow();
        const start = opened.length;
        if (label === 'provider selection') {
          await waitFor(
            () =>
              win.webContents.executeJavaScript("!!document.querySelector('button[name=authProvider][value=google]')"),
            20000,
          );
        } else {
          await win.webContents.loadURL('data:text/html,<body>Guest sign-in test</body>');
        }
        if (label === 'redirect') {
          void win.webContents.loadURL(`http://127.0.0.1:${redirectServer.address().port}/`).catch(() => {});
        } else {
          await win.webContents.executeJavaScript(`setTimeout(() => { ${action} }, 0); true`);
        }
        const handedOff = await waitFor(() => !!getCookieWindow() && !getLoginWindow() && opened.length > start, 7000);
        const importer = getCookieWindow();
        const choices =
          importer &&
          (await waitFor(
            () =>
              importer.webContents.executeJavaScript(
                "document.getElementById('google-methods')?.hidden === false && !document.getElementById('key-fields').hidden && (document.getElementById('use-cookies').click(), !document.getElementById('cookie-fields').hidden)",
              ),
            5000,
          ));
        check(
          `Google ${label} opens a fresh browser sign-in and local import`,
          handedOff &&
            choices &&
            opened.length === start + 1 &&
            opened[start] === 'https://www.destiny.gg/login?follow=%2Fprofile' &&
            embeddedGoogleRequests === 0 &&
            (await R('return await window.dggDesktop.auth.savedLogin()')) === savedBeforeGoogle,
        );
        if (importer && !importer.isDestroyed()) importer.close();
        if (!win.isDestroyed()) win.close();
      };
      await exerciseGoogle(
        'provider selection',
        "document.querySelector('button[name=authProvider][value=google]').click()",
      );
      await exerciseGoogle('redirect');
      await exerciseGoogle('navigation', `location.assign(${JSON.stringify(googlePage)})`);
      await exerciseGoogle('popup', `window.open(${JSON.stringify(googlePage)})`);
      await exerciseGoogle(
        'subframe',
        `const frame = document.createElement('iframe'); frame.src = ${JSON.stringify(googlePage)}; document.body.append(frame)`,
      );
    } finally {
      redirectServer.close();
      googleSession.webRequest.onSendHeaders(null);
    }

    // Kick and X still offer their embedded sign-in prompt.
    // Only their sign-in page is opened; nothing is typed or submitted.
    for (const [value, name, host] of [
      ['kick', 'Kick', /kick\.com/],
      ['twitter', 'X', /(^|\.|\/)(x|twitter)\.com/],
    ]) {
      await waitFor(() => !getLoginWindow(), 5000);
      openLoginWindow();
      const pw = getLoginWindow();
      await waitFor(
        () => pw.webContents.executeJavaScript(`!!document.querySelector('button[name=authProvider][value=${value}]')`),
        20000,
      );
      const before = prompts.length;
      await pw.webContents.executeJavaScript(
        `document.querySelector('button[name=authProvider][value=${value}]').click(); true`,
      );
      await waitFor(() => prompts.length > before, 20000);
      check(
        `choosing ${name} offers the session-cookie dialog`,
        prompts.length === before + 1 &&
          new RegExp(`${name} usually refuses`).test(prompts[before]) &&
          host.test(pw.webContents.getURL()),
        { prompts: prompts.slice(before), host: new URL(pw.webContents.getURL()).hostname },
      );
      pw.close();
    }

    // Login prompt › "Log in with session cookies": the guided cookie dialog,
    // whose first step opens destiny.gg's login page in the default browser.
    check(
      'login prompt has no separate "Log in with browser"',
      await R("c.layout.showLogin(); return !document.querySelector('#chat-login-screen [data-action=browser]')"),
    );
    win.show();
    await wait(400);
    const prompt = await R(
      "const el = document.getElementById('chat-login-screen'); return { shown: !el.hidden, text: el.textContent }",
    );
    check(
      'login prompt offers session cookies and names Twitch, Google, Kick and X',
      prompt.shown && /Log in with session cookies/.test(prompt.text) && /Twitch, Google, Kick or X/.test(prompt.text),
      prompt.shown,
    );
    await shot(wc, '6a-login-prompt');
    await R("document.querySelector('#chat-login-screen [data-action=cookie]').click(); return true");
    await waitFor(() => !!getCookieWindow(), 5000);
    const bw = getCookieWindow();
    await waitFor(() => bw.webContents.executeJavaScript('!!window.cookieLogin'), 10000);
    const guide = await bw.webContents.executeJavaScript(
      "({ title: document.getElementById('title').textContent, chromium: !document.querySelector('[data-browser=chromium]').hidden, safari: !document.querySelector('[data-browser=safari]').hidden })",
    );
    check(
      'session-cookie dialog explains the browser steps',
      guide.title === 'Log in with session cookies' && guide.chromium,
      guide,
    );
    opened.length = 0;
    await bw.webContents.executeJavaScript("document.getElementById('open').click(); true");
    await waitFor(() => opened.length > 0, 3000);
    check(
      '"Open the destiny.gg login page" opens the default browser',
      opened[0] === 'https://www.destiny.gg/login?follow=%2Fprofile',
      opened,
    );
    await shot(bw.webContents, '6b-cookie-login');
    bw.close();
    await waitFor(() => !getCookieWindow(), 3000);

    openCookieLogin();
    const cw = getCookieWindow();
    await waitFor(() => cw.webContents.executeJavaScript('!!window.cookieLogin'), 10000);
    const res = await cw.webContents.executeJavaScript("window.cookieLogin.submit('bogus-session-id', '')");
    check('cookie login rejects invalid cookies', res && res.ok === false, res);
    const leftover = [
      ...(await dggSession().cookies.get({ name: 'sid' })),
      ...(await dggSession().cookies.get({ name: 'rememberme' })),
    ].filter((c) => c.value === 'bogus-session-id');
    check('rejected cookies are not saved', leftover.length === 0, leftover.length);
    cw.close();

    // Login key: format check, then a real round-trip to destiny.gg chat with a fake key.
    await R('window.dggDesktop.auth.loginWithKey(); return true');
    await waitFor(() => !!getCookieWindow(), 5000);
    const kw = getCookieWindow();
    await waitFor(() => kw.webContents.executeJavaScript('!!window.cookieLogin'), 10000);
    const keyUi = await kw.webContents.executeJavaScript(
      "({ title: document.getElementById('title').textContent, key: !document.getElementById('key-fields').hidden, sid: !document.getElementById('cookie-fields').hidden })",
    );
    check(
      'login-key dialog shows the key field',
      keyUi.title === 'Log in with a login key' && keyUi.key && !keyUi.sid,
      keyUi,
    );
    const shortKey = await kw.webContents.executeJavaScript("window.cookieLogin.submitKey('tooshort')");
    check(
      'login key: rejects a malformed key',
      shortKey.ok === false && /look like a login key/.test(shortKey.error),
      shortKey,
    );
    const fakeKey = await kw.webContents.executeJavaScript(`window.cookieLogin.submitKey('${'z'.repeat(40)}')`);
    check(
      'login key: destiny.gg rejects a fake key',
      fakeKey.ok === false && /didn't accept this login key/.test(fakeKey.error),
      fakeKey,
    );
    const stored = await dggSession().cookies.get({ name: 'authtoken' });
    check('login key: a rejected key is not stored', stored.length === 0, stored.length);
    await shot(kw.webContents, '6c-login-key');
    kw.close();
    await waitFor(() => !getCookieWindow(), 3000);

    // "Log in on your phone": no code for a guest; a QR image for a saved login; only its own window may ask.
    ctx.openPhoneLogin();
    await waitFor(() => !!ctx.getPhoneLoginWindow(), 5000);
    const pw = ctx.getPhoneLoginWindow();
    await waitFor(() => pw.webContents.executeJavaScript('!!window.phoneLogin'), 10000);
    const guestCode = await pw.webContents.executeJavaScript('window.phoneLogin.code()');
    check('phone login: no code for a guest', guestCode && guestCode.ok === false, guestCode);
    const phoneKey = 'q'.repeat(40);
    await dggSession().cookies.set({
      url: 'https://www.destiny.gg',
      domain: '.destiny.gg',
      path: '/',
      secure: true,
      httpOnly: true,
      name: 'authtoken',
      value: phoneKey,
      expirationDate: Date.now() / 1000 + 600,
    });
    const keyCode = await pw.webContents.executeJavaScript('window.phoneLogin.code()');
    check(
      'phone login: a saved login becomes a QR image (not text)',
      keyCode && keyCode.ok === true && /^data:image\/gif;base64,/.test(keyCode.dataUrl) && keyCode.kind === 'key',
      keyCode && { ok: keyCode.ok, kind: keyCode.kind },
    );
    check('phone login: the window is protected from screen capture', pw.isContentProtected?.() !== false);
    const chatSide = await getMainWindow().webContents.executeJavaScript(
      '({ api: typeof window.phoneLogin, open: typeof window.dggDesktop.auth.loginOnPhone })',
    );
    check(
      'phone login: the chat UI can only open the window, not read the code',
      chatSide.api === 'undefined' && chatSide.open === 'function',
      chatSide,
    );
    await dggSession().cookies.remove('https://www.destiny.gg', 'authtoken');
    pw.close();
    await waitFor(() => !ctx.getPhoneLoginWindow(), 3000);

    // --- skins ---------------------------------------------------------------
    {
      // The login checks can reconnect the guest socket. Keep live ME and NAMES
      // from replacing the simulated skin fixtures and settings.
      await R('c.source.disconnect()');
      const skinNow = Date.now();
      const skinMsg = (nick, data, ts) =>
        sim(
          `MSG ${JSON.stringify({ id: 990000 + nick.length, nick, roles: [], features: [], createdDate: '2020-01-01T00:00:00Z', watching: null, subscription: null, patreonMember: false, photo: 'buddy', timestamp: ts, data })}`,
        );
      const css = (sel, prop) =>
        R(
          `const e = document.querySelector(${JSON.stringify(sel)}); return e ? getComputedStyle(e).getPropertyValue(${JSON.stringify(prop)}).trim() : null`,
        );
      const rootVar = (name) =>
        R(`return getComputedStyle(document.documentElement).getPropertyValue('--${name}').trim()`);
      const skinsDir = path.join(app.getPath('userData'), 'skins');

      await waitFor(() => R('return c.skins.isLoaded'), 5000);
      const list = await R('return c.skins.all.map((s) => s.id)');
      check(
        'skins: Default and Matrix are built in, Default is in use',
        list[0] === 'default' && list.includes('matrix') && (await R('return c.skins.active.id')) === 'default',
        list,
      );

      // The Default skin's DGGr emote (the app icon), drawn from the skin's image.
      check(
        'skins: Default has the DGGr emote',
        await R("const e = c.emotes.get('DGGr'); return !!e && e.provider === 'skin' && e.render === 'image'"),
      );
      await skinMsg('SkinTester', 'look DGGr here', skinNow);
      const dggrEmote = await waitFor(
        () =>
          R(`const e = [...document.querySelectorAll('.chat-lines .emote[data-emote="DGGr"]')].pop();
             return !!e && getComputedStyle(e).backgroundImage.startsWith('url("data:image/png') && parseFloat(getComputedStyle(e).width) === 32;`),
        5000,
      );
      check('skins: DGGr shows as the app icon in chat', dggrEmote);
      await R("document.querySelector('[data-tool=emotes]').click(); return true");
      await wait(400);
      check(
        'skins: the emote picker lists skin emotes in their own section',
        await R(`return [...document.querySelectorAll('[data-menu=emotes] .emote-section')].some((s) =>
          /Skin emotes/.test(s.querySelector('.emote-section-title').textContent) && !!s.querySelector('[data-emote="DGGr"], .emote.DGGr'))`),
      );
      await R("document.querySelector('[data-tool=emotes]').click(); return true");

      // Settings › Skin › Customize opens the editor.
      await R("document.querySelector('[data-tool=settings]').click(); return true");
      await wait(300);
      check(
        'skins: Settings lists the skins',
        await R(
          "const s = document.querySelector('[data-menu=settings] select[name=app-skin]'); return !!s && s.value === 'default' && [...s.options].some((o) => o.value === 'matrix')",
        ),
      );
      check(
        'skins: Settings lists all twelve new accent skins',
        await R(`const expected = ${JSON.stringify(Object.keys(chatGptSkins))};
          const options = [...document.querySelectorAll('[data-menu=settings] select[name=app-skin] option')];
          return expected.every((id) => options.some((option) => option.value === id));`),
      );
      await R(
        "[...document.querySelectorAll('[data-menu=settings] button')].find((b) => /Customize skins/.test(b.textContent)).click(); return true",
      );
      await wait(300);
      check(
        'skins: the Skins menu opens from Settings',
        await R(
          "const m = document.querySelector('[data-menu=skins]'); return !!m && !m.hidden && document.querySelector('[data-menu=settings]').hidden && m.querySelectorAll('.skin-card').length >= 2",
        ),
      );
      await shot(wc, '8-skins-default');
      for (const id of ['paper-mint', 'blue-hour', 'plum-ink']) {
        const applied = await R(`const id = ${JSON.stringify(id)};
          document.querySelector('.skin-card[data-skin="' + id + '"]').click();
          return c.skins.active.id === id && getComputedStyle(document.documentElement)
            .getPropertyValue('--accent').trim() === c.skins.get(id).colors.accent;`);
        check(`skins: selecting ${id} applies its accent`, applied);
        await R('await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));');
        await shot(wc, `8-skins-${id}`);
      }
      for (const id of ['mist-blue', 'cobalt-night']) {
        const scheme = chatGptSkins[id];
        const applied = await R(`const id = ${JSON.stringify(id)};
          document.querySelector('.skin-card[data-skin="' + id + '"]').click();
          const style = getComputedStyle(document.documentElement);
          const skin = c.skins.active;
          return skin.id === id && style.colorScheme === ${JSON.stringify(scheme)} &&
            ['bg', 'accent'].every((key) => style.getPropertyValue('--' + key).trim() === skin.colors[key]);`);
        check(`skins: selecting ${id} applies its ${scheme} palette`, applied);
        await R('await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));');
        await shot(wc, `8-skins-${id}`);
      }

      // Switch to Matrix by its card.
      await R("document.querySelector('[data-menu=skins] .skin-card[data-skin=matrix]').click(); return true");
      await wait(500);
      const matrix = {
        active: await R('return c.skins.active.id'),
        bg: await rootVar('bg'),
        font: await css('body', 'font-family'),
        rain: await R("const cv = document.querySelector('#skin-bg canvas.skin-rain'); return !!cv && cv.width > 0"),
        dggr: await R("return c.emotes.has('DGGr')"),
        name: await css('.chat-lines .msg-chat[data-username="skintester"] > .user', 'color'),
      };
      check(
        'skins: Matrix makes the chat green on black, monospace, with digital rain',
        matrix.active === 'matrix' &&
          matrix.bg === '#000000' &&
          /monospace/.test(matrix.font) &&
          matrix.rain &&
          matrix.name === 'rgb(31, 174, 75)',
        matrix,
      );
      check('skins: Matrix has no DGGr emote (only Default does)', matrix.dggr === false);
      // The other built-ins apply, and Kasane Teto shows her official art behind the chat.
      const others = [];
      for (const id of ['matrix-orange', 'matrix-blue', 'matrix-red', 'matrix-pink', 'teto']) {
        await R(`c.skins.activate(${JSON.stringify(id)}); return true`);
        await wait(300);
        others.push({
          id,
          accent: await rootVar('accent'),
          bg: await css('#skin-bg .skin-bg-art', 'background-image'),
          emotesIcon: await css('#chat-tools-wrap svg.icon[data-icon=smile]', 'background-image'),
          usersIcon: await css('#chat-tools-wrap svg.icon[data-icon=users]', 'background-image'),
        });
        if (id === 'teto' || id === 'matrix-blue') {
          await R("document.querySelector('[data-menu=skins] .menu-close')?.click(); return true");
          if (id === 'teto') {
            // The official art is a 4 MB PNG from kasaneteto.jp: wait until it has loaded.
            await R(
              "await new Promise((res) => { const i = new Image(); i.onload = i.onerror = res; i.src = 'https://kasaneteto.jp/assets/download/illust-logo/official_illust_teto_sv2.png'; setTimeout(res, 20000); }); return true",
            );
          }
          await wait(1200);
          await shot(wc, `9c-skins-${id}`);
          await R("c.menus.get('skins').show(); return true");
        }
      }
      check(
        'skins: the colour Matrix variants and Kasane Teto (art, emote and users icons) apply',
        new Set(others.map((o) => o.accent)).size === 5 &&
          /kasaneteto\.jp\/assets\/download\/illust-logo\/official_illust_teto_sv2\.png/.test(others[4].bg) &&
          others[4].emotesIcon.startsWith('url("data:image/png') &&
          others[4].usersIcon.startsWith('url("data:image/png') &&
          others[4].usersIcon !== others[4].emotesIcon &&
          others[0].emotesIcon === 'none',
        others,
      );
      // CRT screens: scanline overlay over the app, glowing text, monochrome colours.
      await R("document.querySelector('[data-menu=skins] .menu-close')?.click(); return true");
      const crts = [];
      for (const id of ['crt', 'crt-orange', 'crt-real', 'crt-orange-real']) {
        await R(`c.skins.activate(${JSON.stringify(id)}); return true`);
        await wait(1200);
        crts.push({
          id,
          bg: await rootVar('bg'),
          fx: await css('#skin-fx', 'display'),
          scan: await R("return getComputedStyle(document.querySelector('#skin-fx'), '::before').backgroundImage"),
          clicks: await css('#skin-fx', 'pointer-events'),
          glow: await css('#app', 'text-shadow'),
          font: await css('.chat-lines', 'font-family'),
          emote: await css('.chat-lines .emote', 'filter'),
          tint: await R("return document.querySelector('#dggr-emote-tint feColorMatrix').getAttribute('values')"),
        });
        await shot(wc, `9d-skins-${id}`);
      }
      check(
        'skins: CRT Monitor and Orange CRT draw scanlines over the app, glowing text, and take no clicks',
        crts.every(
          (s) =>
            s.fx === 'block' &&
            /repeating-linear-gradient/.test(s.scan) &&
            s.clicks === 'none' &&
            /px/.test(s.glow) &&
            /monospace/.test(s.font),
        ) &&
          crts[0].bg === '#030a04' &&
          crts[1].bg !== crts[0].bg,
        crts,
      );
      check(
        'skins: the Real CRT skins tint emotes in the screen colour; the others keep them in colour',
        crts.slice(2).every((s) => /url\("?#dggr-emote-tint"?\)/.test(s.emote)) &&
          crts[2].tint !== crts[3].tint &&
          crts.slice(0, 2).every((s) => !/dggr-emote-tint/.test(s.emote)),
        crts.map(({ id, emote, tint }) => ({ id, emote, tint })),
      );
      const zeroCrt = await R(`
        const skin = c.skins.active;
        c.skins.apply({ ...skin, background: { ...skin.background, opacity: 0 } });
        const fx = document.querySelector('#skin-fx');
        return { display: getComputedStyle(fx).display, glow: getComputedStyle(c.layout.root).textShadow,
          rolling: getComputedStyle(fx, '::before').animationName };
      `);
      check(
        'skins: zero CRT strength removes the overlay, rolling band and glow',
        zeroCrt.display === 'none' && zeroCrt.rolling === 'none' && zeroCrt.glow === 'none',
        zeroCrt,
      );
      await R("c.skins.activate('matrix'); return true");
      await wait(300);
      check('skins: the CRT overlay is gone on other skins', (await css('#skin-fx', 'display')) === 'none');
      await R("c.menus.get('skins').show(); return true");
      // Matrix name styles by tier/role/person, and their animations really run.
      const flairMsg = (nick, features, ts) =>
        sim(
          `MSG ${JSON.stringify({ id: 991000 + nick.length, nick, roles: [], features, createdDate: '2020-01-01T00:00:00Z', watching: null, subscription: null, patreonMember: false, photo: 'buddy', timestamp: ts, data: 'hi' })}`,
        );
      await flairMsg('TierOneSub', ['subscriber', 'flair13'], skinNow + 2);
      await flairMsg('TierTwoSub', ['subscriber', 'flair1'], skinNow + 3);
      await flairMsg('TierFiveSub', ['subscriber', 'flair42'], skinNow + 4);
      await flairMsg('SomeMod', ['moderator', 'flair3'], skinNow + 5);
      await flairMsg('Destiny', ['admin', 'flair12'], skinNow + 6);
      await flairMsg('MrMouton', ['moderator', 'flair42'], skinNow + 7);
      // Tagged people keep their tier's effect (a tagged tier 5 sub stays rainbow).
      await R("c.taggedNicks.set('taggedfive', 'green'); c.taggedNicks.set('taggedone', 'green'); return true");
      await flairMsg('TaggedFive', ['subscriber', 'flair42'], skinNow + 8);
      await flairMsg('TaggedOne', ['subscriber', 'flair13'], skinNow + 9);
      await wait(300);
      const nameStyle = (nick) =>
        R(`const e = [...document.querySelectorAll('.chat-lines .msg-chat[data-username="${nick}"] > .user')].pop(); if (!e) return null;
           const s = getComputedStyle(e); return { color: s.color, fill: s.webkitTextFillColor, bgPos: s.backgroundPosition, filter: s.filter, anim: s.animationName }`);
      const sample = async () => ({
        t1: await nameStyle('tieronesub'),
        t2: await nameStyle('tiertwosub'),
        t5: await nameStyle('tierfivesub'),
        mod: await nameStyle('somemod'),
        destiny: await nameStyle('destiny'),
        mouton: await nameStyle('mrmouton'),
      });
      const a = await sample();
      await wait(1100);
      const b = await sample();
      check(
        'skins: Matrix colours unsubbed darker green, tier 1 bright green, tier 2 orange',
        a.t1?.color === 'rgb(93, 255, 143)' && a.t2?.color === 'rgb(255, 154, 31)',
        { t1: a.t1?.color, t2: a.t2?.color },
      );
      check(
        'skins: Matrix tier 5 rainbow moves and has a white glow',
        a.t5?.fill === 'rgba(0, 0, 0, 0)' && a.t5.bgPos !== b.t5?.bgPos && /drop-shadow/.test(a.t5.filter),
        { a: a.t5, b: b.t5?.bgPos },
      );
      check(
        'skins: Matrix moderators and Destiny pulse slowly between colours',
        a.mod?.color !== b.mod?.color && a.destiny?.color !== b.destiny?.color,
        { mod: [a.mod?.color, b.mod?.color], destiny: [a.destiny?.color, b.destiny?.color] },
      );
      // The user list shows the same name styles.
      await sim(
        `JOIN ${JSON.stringify({ nick: 'ListFiver', roles: [], features: ['subscriber', 'flair42'], createdDate: '2020-01-01T00:00:00Z', timestamp: skinNow + 10 })}`,
      );
      await R("c.menus.get('users').show(); return true");
      await wait(400);
      const listFiveStyle = () =>
        R(`const e = document.querySelector('[data-menu=users] .user-entry[data-username="listfiver"] > .user'); if (!e) return null;
         const s = getComputedStyle(e); return { fill: s.webkitTextFillColor, anim: s.animationName }`);
      const listFive = await listFiveStyle();
      const listDestiny = await R(
        `const e = document.querySelector('[data-menu=users] .user-entry[data-username="destiny"] > .user'); return e ? getComputedStyle(e).animationName : 'not in list'`,
      );
      check(
        'skins: the user list shows skin name styles (tier 5 rainbow)',
        listFive?.fill === 'rgba(0, 0, 0, 0)' && listFive.anim === 'dggr-name-slide',
        { listFive, listDestiny },
      );
      wc.debugger.attach();
      try {
        await wc.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        });
        const still = { chat: await sample(), list: await listFiveStyle() };
        check(
          'skins: reduced motion stops tier, moderator and custom name animations in chat and the user list',
          still.chat.t5?.anim === 'none' &&
            still.chat.mod?.anim === 'none' &&
            still.chat.mod?.fill === 'rgb(184, 184, 184)' &&
            still.chat.destiny?.anim === 'none' &&
            still.list?.anim === 'none',
          still,
        );
      } finally {
        await wc.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
        });
        wc.debugger.detach();
      }
      await R("c.menus.get('users').hide(); c.menus.get('skins').show(); return true");
      const taggedFive = await nameStyle('taggedfive');
      const taggedOne = await nameStyle('taggedone');
      check(
        'skins: a tagged tier 5 sub keeps the rainbow; a tagged tier 1 sub gets the tagged colour',
        taggedFive?.fill === 'rgba(0, 0, 0, 0)' &&
          a.t5 &&
          taggedFive.bgPos !== undefined &&
          taggedOne?.color === 'rgb(198, 255, 158)',
        { taggedFive, taggedOne },
      );
      check(
        'skins: Matrix MrMouton is gold with a glow (his own style wins over moderator)',
        a.mouton?.color === 'rgb(255, 197, 49)' && /drop-shadow/.test(a.mouton.filter),
        a.mouton,
      );
      await skinMsg('SkinTester', 'wake up', skinNow + 1);
      check(
        'skins: new messages get the skin’s animation (Matrix: type in)',
        await waitFor(
          () =>
            R(
              "const m = [...document.querySelectorAll('.chat-lines .msg-chat')].pop(); return m.classList.contains('skin-enter') || /dggr-msg-typein/.test(getComputedStyle(m).animationName)",
            ),
          1500,
          50,
        ),
      );
      await shot(wc, '9-skins-matrix');
      await R("document.querySelector('[data-menu=skins] .menu-close').click(); return true");
      await wait(1200);
      await shot(wc, '9b-skins-matrix-chat');
      await R("c.menus.get('skins').show(); return true");
      await wait(200);

      check(
        'skins: a failed write leaves the previous skin active and the new skin out of the picker',
        await R(`
          const persist = c.skins.persist;
          c.skins.persist = async () => false;
          const menu = document.querySelector('[data-menu=skins]');
          const selected = c.skins.active.id;
          const count = menu.querySelectorAll('.skin-card').length;
          try {
            [...menu.querySelectorAll('.skin-actions button')].find((button) => button.textContent === 'New skin').click();
            await new Promise((resolve) => setTimeout(resolve, 0));
            return c.skins.active.id === selected && (await c.bridge.prefs.get()).skin === selected &&
              menu.querySelectorAll('.skin-card').length === count && menu.querySelector('.skin-note').textContent.includes('Couldn’t save');
          } finally {
            c.skins.persist = persist;
          }
        `),
      );
      check(
        'skins: previewing a name colour and failing to save it leaves the built-in untouched',
        await R(`
          const editor = c.menus.get('skins');
          const persist = c.skins.persist;
          c.skins.persist = async () => false;
          const menu = document.querySelector('[data-menu=skins]');
          menu.querySelector('[data-section=names]').click();
          const active = c.skins.active;
          const original = active.names.everyone.color;
          const previewColour = () => getComputedStyle(menu.querySelector('.skin-name-preview[data-name-key=everyone]')).color;
          const originalPreview = previewColour();
          try {
            const picker = menu.querySelector('[name=name-color-everyone-picker]');
            picker.value = '#123456';
            picker.dispatchEvent(new Event('input'));
            const previewIsProvisional = previewColour() === 'rgb(18, 52, 86)' && active.names.everyone.color === original;
            menu.querySelector('.menu-close').click();
            editor.show();
            const previewClearedOnClose = previewColour() === originalPreview;
            const hex = menu.querySelector('[name=name-color-everyone]');
            hex.value = '#abcdef';
            hex.dispatchEvent(new Event('change'));
            await new Promise((resolve) => setTimeout(resolve, 0));
            return previewIsProvisional && previewClearedOnClose && c.skins.active === active && previewColour() === originalPreview &&
              active.names.everyone.color === original && menu.querySelector('[name=name-color-everyone]').value === original;
          } finally {
            c.skins.persist = persist;
          }
        `),
      );

      // Editing a built-in skin makes a copy, saved as a file.
      await R(`const t = document.querySelector('[data-menu=skins] [data-section=colors]'); t.click(); return true`);
      await wait(200);
      await R(
        `const i = document.querySelector('[data-menu=skins] input[name=color-accent]'); i.value = '#ff00aa'; i.dispatchEvent(new Event('change')); return true`,
      );
      await waitFor(() => R("return c.skins.active.base === 'matrix'"), 3000);
      const copy = await R(
        'const s = c.skins.active; return { id: s.id, name: s.name, base: s.base, accent: s.colors.accent }',
      );
      const copyFile = path.join(skinsDir, `${copy.id}.json`);
      check(
        'skins: changing a built-in skin edits a copy, saved on the device',
        /^skin-/.test(copy.id) &&
          copy.name === 'Matrix copy' &&
          copy.base === 'matrix' &&
          copy.accent === '#ff00aa' &&
          (await rootVar('accent')) === '#ff00aa' &&
          fs.existsSync(copyFile) &&
          JSON.parse(fs.readFileSync(copyFile, 'utf8')).colors.accent === '#ff00aa',
        copy,
      );
      check(
        'skins: built-in Matrix itself is unchanged',
        await R("return c.skins.get('matrix').colors.accent === '#00ff41'"),
      );
      check(
        'skins: the skin in use is saved as a preference',
        await waitFor(() => settings().skin === copy.id, 3000),
        settings().skin,
      );

      check(
        'skins: switching skins or reopening the editor cancels an old image pick, while edits keep it open',
        await R(`
          const bridge = c.bridge;
          const editor = c.menus.get('skins');
          const selected = c.skins.active.id;
          const background = { ...c.skins.active.background };
          const accent = c.skins.active.colors.accent;
          const pickImage = editor.pickImage;
          let pending;
          editor.pickImage = (...args) => (pending = pickImage.apply(editor, args));
          const dataUrl = document.createElement('canvas').toDataURL('image/png');
          const chooseSkin = (id) => editor.el.querySelector('[data-skin="' + id + '"]').click();
          const chooseImage = async (interact) => {
            let resolvePick;
            const pick = new Promise((resolve) => { resolvePick = resolve; });
            c.bridge = { ...bridge, skins: { ...bridge.skins, pickImage: () => pick } };
            pending = null;
            editor.el.querySelector('[data-section=background]').click();
            editor.el.querySelector('[data-name=bg-kind] [data-value=image]').click();
            if (!pending) throw new Error('The background picker did not open');
            await interact();
            resolvePick({ dataUrl, name: 'background.png' });
            await pending;
            const kind = c.skins.active.background.kind;
            if (kind !== background.kind) await c.skins.update((skin) => (skin.background = { ...background }));
            return kind;
          };
          try {
            const switched = await chooseImage(async () => {
              chooseSkin('matrix');
              chooseSkin(selected);
              await bridge.prefs.get();
            });
            const reopened = await chooseImage(() => {
              editor.el.querySelector('.menu-close').click();
              editor.show();
            });
            const edited = await chooseImage(() => c.skins.update((skin) => (skin.colors.accent = '#332211')));
            return switched === 'rain' && reopened === 'rain' && edited === 'image' &&
              c.skins.active.id === selected && c.skins.active.colors.accent === '#332211';
          } finally {
            editor.pickImage = pickImage;
            c.bridge = bridge;
            if (c.skins.active.id !== selected) c.skins.activate(selected);
            await c.skins.update((skin) => {
              skin.background = background;
              skin.colors.accent = accent;
            });
          }
        `),
      );

      // Names: one person, with an effect.
      await R(
        `c.skins.update((s) => { s.names.users.skintester = { color: '#ff00ff', color2: null, effect: 'rainbow', halo: null }; }); return true`,
      );
      await wait(200);
      const named = {
        fill: await css('.chat-lines .msg-chat[data-username="skintester"] > .user', '-webkit-text-fill-color'),
        anim: await css('.chat-lines .msg-chat[data-username="skintester"] > .user', 'animation-name'),
        other: await css('.chat-lines .msg-chat[data-username="skintester"] > .ctrl', 'color'),
      };
      check(
        'skins: a chosen person’s name gets the rainbow effect',
        named.fill === 'rgba(0, 0, 0, 0)' && named.anim === 'dggr-name-slide',
        named,
      );

      // Icons and a background image (images made in the page; real pick dialogs can't be automated).
      await R(`const cv = document.createElement('canvas'); cv.width = 24; cv.height = 24; const g = cv.getContext('2d'); g.fillStyle = '#f0f'; g.fillRect(4, 4, 16, 16);
        const png = cv.toDataURL('image/png');
        c.skins.update((s) => { s.icons.smile = { image: png, tint: false }; s.background = { ...s.background, kind: 'image', image: png, fit: 'tile', opacity: 50 }; });
        return true`);
      await wait(300);
      check(
        'skins: an icon can be replaced by an image',
        (await css('#chat-tools-wrap svg.icon[data-icon=smile]', 'background-image'))?.startsWith(
          'url("data:image/png',
        ),
      );
      check(
        'skins: a background image shows behind the chat',
        (await css('#skin-bg .skin-bg-art', 'background-image'))?.startsWith('url("data:image/png') &&
          (await css('#skin-bg .skin-bg-art', 'opacity')) === '0.5' &&
          !(await R("return !!document.querySelector('#skin-bg canvas')")),
      );
      await R(`c.skins.update((s) => { s.background.kind = 'texture'; s.background.texture = 'grid'; }); return true`);
      await wait(200);
      check(
        'skins: textures are drawn by CSS',
        /linear-gradient/.test(await css('#skin-bg .skin-bg-art', 'background-image')),
      );
      await shot(wc, '10-skins-edited');
      for (const tab of ['names', 'background', 'icons', 'text']) {
        await R(`document.querySelector('[data-menu=skins] [data-section=${tab}]').click(); return true`);
        await wait(250);
        await shot(wc, `10-skins-tab-${tab}`);
      }

      // Both GIFs have the same byte length and display width, with different palettes.
      const lanterns = [
        { image: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAAAAAAALAAAAAABAAEAAAIBRAA7', height: 18 },
        { image: 'data:image/gif;base64,R0lGODlhAQABAIAAAH8AAP///yH5BAAAAAAALAAAAAABAAEAAAIBRAA7', height: 25 },
      ];
      const lanternSkins = await R(`
        const ids = [];
        for (const [index, emote] of ${JSON.stringify(lanterns)}.entries()) {
          const result = await c.skins.importText(JSON.stringify({
            format: 'dggr-skin', version: 2, name: 'Lantern skin ' + index,
            emotes: [{ prefix: 'SkinTestLantern', width: 24, ...emote }],
          }));
          if (result.error) throw new Error(result.error);
          ids.push(result.skin.id);
        }
        return ids;
      `);
      const renderedLanterns = [];
      for (const [message, index] of [0, 1, 0].entries()) {
        await R(`c.skins.activate(${JSON.stringify(lanternSkins[index])}); return true`);
        await skinMsg('SkinTester', `lantern SkinTestLantern number ${message}`, skinNow + 2 + message);
        renderedLanterns.push(
          await R(`
            const e = [...document.querySelectorAll('.chat-lines .emote[data-emote=SkinTestLantern]')].pop();
            return !!e && e.style.backgroundImage.includes(${JSON.stringify(lanterns[index].image)})
              && e.style.height === '${lanterns[index].height}px';
          `),
        );
      }
      check(
        'skins: switching imports changes artwork and size for an emote with the same code',
        renderedLanterns.every(Boolean),
      );
      await R(`
        c.skins.activate(${JSON.stringify(copy.id)});
        for (const id of ${JSON.stringify(lanternSkins)}) await c.skins.remove(id);
        return true;
      `);

      // Export → import gives the same skin under a new id.
      const roundTrip = await R(`const before = c.skins.active; const text = JSON.stringify(before);
        const r = await c.skins.importText(text); if (r.error) return r;
        return { newId: r.skin.id !== before.id, same: JSON.stringify({ ...r.skin, id: 0, name: 0 }) === JSON.stringify({ ...before, id: 0, name: 0 }), name: r.skin.name, active: c.skins.active.id === r.skin.id, dropped: r.dropped.length }`);
      check(
        'skins: an exported skin imports as an identical new skin',
        roundTrip.newId && roundTrip.same && roundTrip.active && roundTrip.dropped === 0,
        roundTrip,
      );

      // A hostile skin file: bad values are dropped, nothing reaches the CSS.
      const hostile = await R(`const r = await c.skins.importText(JSON.stringify({
          format: 'dggr-skin', version: 1, name: 'Evil<script>',
          colors: { bg: 'red; } body { display: none', accent: 'url(https://example.com/x)', text: '#123456' },
          background: { kind: 'image', image: 'https://example.com/a.png' },
          names: { users: { 'a"]{}*{color:red': { color: '#fff' }, ok_nick: { color: 'expression(alert(1))', effect: 'glow' } } },
          icons: { smile: { image: 'data:image/png;base64,PHN2Zz48L3N2Zz4=' }, bogus: { image: 'x' } },
          emotes: [{ prefix: 'Bad Emote', image: 'x' }],
          text: { font: 'Comic Sans; } *{', size: 9999 },
        }));
        if (r.error) return { error: r.error };
        const style = document.getElementById('skin-style').textContent;
        return { dropped: r.dropped.length, name: r.skin.name, bgKind: r.skin.background.kind, size: r.skin.text.size, font: r.skin.text.font,
          text: r.skin.colors.text, badInCss: /example\\.com|display: none|expression|script|\\]\\{\\}/.test(style), okNick: r.skin.names.users.ok_nick, id: r.skin.id }`);
      check(
        'skins: a hostile skin file is cleaned (bad values dropped, nothing unsafe in the CSS)',
        hostile.dropped >= 6 &&
          hostile.bgKind === 'none' &&
          hostile.size === 22 &&
          hostile.font === 'default' &&
          hostile.text === '#123456' &&
          !hostile.badInCss &&
          hostile.okNick?.color === null &&
          hostile.okNick?.effect === 'glow',
        hostile,
      );

      // Delete the imported skins again; their files go too.
      const imported = await R(
        `return c.skins.all.filter((s) => !c.skins.isBuiltin(s.id) && s.id !== ${JSON.stringify(copy.id)}).map((s) => s.id)`,
      );
      const confirmations = await R(`
        const [first, second] = ${JSON.stringify(imported)};
        const menu = document.querySelector('[data-menu=skins]');
        const select = async (id) => {
          menu.querySelector('.skin-card[data-skin="' + id + '"]').click();
          await c.bridge.prefs.get();
        };
        const deleteButton = () => [...menu.querySelectorAll('.skin-actions button')].find((b) => b.textContent.startsWith('Delete'));
        await select(first);
        deleteButton().click();
        const firstArmed = deleteButton().textContent === 'Delete it?';
        await select(second);
        deleteButton().click();
        const secondArmed = deleteButton().textContent === 'Delete it?' && !!c.skins.get(second);
        return { firstArmed, secondArmed };
      `);
      check(
        'skins: changing selection requires a new confirmation before deleting another skin',
        confirmations.firstArmed && confirmations.secondArmed,
        confirmations,
      );
      if (confirmations.secondArmed) {
        const target = path.join(skinsDir, `${imported[1]}.json`);
        const backup = target + '.bak';
        // Put a directory in the skin file's place to make the native deletion fail.
        fs.renameSync(target, backup);
        fs.mkdirSync(target);
        try {
          await R(`
            const button = document.querySelector('.skin-actions .btn:last-child');
            if (button.textContent === 'Delete') button.click();
            button.click();
            return true;
          `);
          check(
            'skins: a failed delete leaves the skin selected and the editor reports the error',
            await waitFor(
              () =>
                R(`const id = ${JSON.stringify(imported[1])};
                  return c.skins.active.id === id && (await c.bridge.prefs.get()).skin === id &&
                    !!document.querySelector('.skin-card[data-skin="' + id + '"]') &&
                    document.querySelector('.skin-note').textContent.includes('Couldn’t delete');`),
              3000,
            ),
          );
        } finally {
          fs.rmdirSync(target);
          fs.renameSync(backup, target);
        }
        await R(`
          const button = document.querySelector('.skin-actions .btn:last-child');
          button.click();
          button.click();
          return true;
        `);
        check(
          'skins: retrying the delete removes only the confirmed skin',
          (await waitFor(() => !fs.existsSync(target), 3000)) &&
            fs.existsSync(path.join(skinsDir, `${imported[0]}.json`)),
        );
      }
      for (const id of imported) await R(`await c.skins.remove(${JSON.stringify(id)}); return true`);
      check(
        'skins: deleting a skin removes its file',
        imported.length === 2 && imported.every((id) => !fs.existsSync(path.join(skinsDir, `${id}.json`))),
        imported,
      );

      // "Show emotes as text": the toggle next to "Disable animations", and a skin's default.
      await R("c.skins.activate('default'); return true");
      await skinMsg('SkinTester', 'text DGGr here', skinNow + 20);
      await R("document.querySelector('[data-tool=settings]').click(); return true");
      await wait(300);
      const toggle = await R(
        "const i = document.querySelector('[data-menu=settings] input[name=app-emotesAsText]'); const prev = i?.closest('label')?.previousElementSibling?.querySelector('input'); return { found: !!i, after: prev?.name }",
      );
      await R(
        "const i = document.querySelector('[data-menu=settings] input[name=app-emotesAsText]'); i.click(); return true",
      );
      await waitFor(() => settings().emotesAsText === true, 3000);
      await wait(200);
      const asText =
        await R(`const e = [...document.querySelectorAll('.chat-lines .emote[data-emote="DGGr"]')].pop(); const s = getComputedStyle(e);
        return { bg: s.backgroundImage, indent: s.textIndent, width: Math.round(e.getBoundingClientRect().width), text: e.textContent, cls: document.getElementById('app').classList.contains('emotes-as-text') }`);
      check(
        'emotes as text: the toggle sits after “Disable animations” and shows emotes as their name',
        toggle.found &&
          toggle.after === 'disableanimations' &&
          asText.cls &&
          asText.bg === 'none' &&
          asText.indent === '0px' &&
          asText.text === 'DGGr' &&
          asText.width > 20,
        { toggle, asText },
      );
      await R("document.querySelector('[data-tool=settings]').click(); return true");
      // A skin that says "images" turns it off when picked; one with no opinion leaves it.
      await R(`c.skins.activate('matrix'); return true`);
      await wait(300);
      const keptOnMatrix = settings().emotesAsText;
      const imagesSkin = await R(
        `const s = await c.skins.create(); c.skins.update((x) => { x.text.emotesAsText = false; }); return s.id`,
      );
      await R("c.skins.activate('default'); return true");
      await R(`c.skins.activate(${JSON.stringify(imagesSkin)}); return true`);
      await waitFor(() => settings().emotesAsText === false, 3000);
      check(
        'emotes as text: a skin with no opinion keeps the setting; a skin that says images turns it off',
        keptOnMatrix === true && settings().emotesAsText === false,
        { keptOnMatrix, after: settings().emotesAsText },
      );
      await R(`await c.skins.remove(${JSON.stringify(imagesSkin)}); return true`);

      // Back to Default from Settings.
      await R("document.querySelector('[data-tool=settings]').click(); return true");
      await wait(300);
      await R(
        "const s = document.querySelector('[data-menu=settings] select[name=app-skin]'); s.value = 'default'; s.dispatchEvent(new Event('change')); return true",
      );
      await wait(400);
      check(
        'skins: switching back to Default restores the app’s look',
        (await R('return c.skins.active.id')) === 'default' &&
          (await rootVar('bg')) === '#111214' &&
          !(await R("return !!document.querySelector('#skin-bg canvas')")) &&
          (await css('#chat-tools-wrap svg.icon[data-icon=smile]', 'background-image')) === 'none' &&
          (await R("return c.emotes.has('DGGr')")),
      );
      await R("document.querySelector('[data-tool=settings]').click(); return true");
    }

    // --- new-version notices ---------------------------------------------------
    {
      // Live: GitHub's latest release, through the proxy (api.github.com is allowlisted).
      // A GitHub rate-limit reply also proves reachability. The fixtures below exercise release content.
      const live =
        await R(`const res = await c.policies.github.run(() => window.dggDesktop.http({ url: ${JSON.stringify(LATEST_RELEASE_API)}, headers: { Accept: 'application/vnd.github+json' } }), (r) => r);
        if (!res) return { coolingDown: c.policies.github.retryAt() > Date.now() };
        let body = {}; try { body = JSON.parse(res.body) ?? {}; } catch {}
        const rateLimited = [403, 429].includes(res.status) &&
          /^https:\\/\\/docs\\.github\\.com\\/rest\\//.test(body.documentation_url) && /rate limit/i.test(body.message);
        return { ok: res.ok, status: res.status, tag: body.tag_name, rateLimited }`);
      check(
        'updates: GitHub’s latest release is reachable through the proxy',
        live.coolingDown || (live.ok && /^v\d+\.\d+\.\d+$/.test(live.tag)) || live.rateLimited,
        live,
      );

      // Publish a fixture while the real window is in the tray, then use its tray click handler.
      win.close();
      const hiddenInTray = await waitFor(() => !win.isVisible(), 3000);
      await serveRelease(R, 'v99.0.0', ['Test feature', 'Bug fixes']);
      bg.tray.emit('click');
      const popupShown = () => R("return !!document.querySelector('.update-dialog')");
      check(
        'updates: restoring the window from the tray discovers a release',
        hiddenInTray && (await waitFor(() => win.isVisible() && popupShown(), 5000)),
      );
      const dialog = await R(`const d = document.querySelector('.update-dialog'); if (!d) return null;
        return { title: d.querySelector('h3').textContent, items: [...d.querySelectorAll('li')].map((l) => l.textContent), modal: d.getAttribute('aria-modal'), buttons: [...d.querySelectorAll('button')].map((b) => b.textContent) }`);
      check(
        'updates: a newer release shows a pop-up with its summary and a link button',
        dialog?.title === 'DGGr 99.0.0 is out' &&
          dialog.items.join('|') === 'Test feature|Bug fixes' &&
          dialog.modal === 'true' &&
          dialog.buttons.includes('See what’s new'),
        dialog,
      );
      await shot(wc, '11-update-popup');
      // Exercise real preload → main IPC. The development app has no eligible installed package.
      await R("document.querySelector('.update-dialog [data-action=install-release]').click()");
      check(
        'updates: the notification Update button reports the native installation result',
        await waitFor(
          () =>
            R(`const d = document.querySelector('.update-dialog');
          return d?.querySelector('[data-action=install-release]').textContent === 'Try again' &&
            d.querySelector('.update-install-status').textContent.includes('packaged');`),
          4000,
        ),
      );
      check(
        'updates: the pop-up is remembered on disk at once',
        await waitFor(() => settings().releaseNotified === 'v99.0.0', 3000),
        settings().releaseNotified,
      );
      const before = opened.length;
      await R("document.querySelector('.update-dialog [data-action=see-release]').click(); return true");
      await wait(200);
      check(
        'updates: “See what’s new” opens the release on GitHub and closes the pop-up',
        opened.slice(before).includes('https://github.com/Rod-Amaral/DGGr/releases/tag/v99.0.0') &&
          !(await R("return !!document.querySelector('.update-dialog')")),
        opened.slice(before),
      );
      // Changed notes prove Settings fetched this tag again after the tray pop-up was dismissed.
      await serveRelease(R, 'v99.0.0', ['Updated release notes']);
      const toggleSettings = () => R("document.querySelector('[data-tool=settings]').click(); return true");
      const seesNotes = (text) =>
        waitFor(
          () =>
            R(
              `return document.querySelector('[data-menu=settings]:not([hidden]) .update-banner:not([hidden]) .update-summary')?.textContent === ${JSON.stringify(text)}`,
            ),
          5000,
        );
      await toggleSettings();
      check(
        'updates: opening Settings refreshes the release without repeating the tray pop-up',
        (await seesNotes('Updated release notes')) && !(await popupShown()),
      );

      const banner = await R(`const b = document.querySelector('[data-menu=settings] .update-banner');
        return { shown: !!b && !b.hidden, first: b === document.querySelector('[data-menu=settings] .chat-menu-inner').firstElementChild, text: b?.querySelector('.update-banner-title')?.textContent }`);
      check(
        'updates: Settings shows the new version at the top, with the link',
        banner.shown && banner.first && /^DGGr 99\.0\.0 is available/.test(banner.text ?? ''),
        banner,
      );
      const beforeBanner = opened.length;
      await R(`window.__installTags = [];
        c.bridge = { ...c.bridge, installRelease: async (tag) => {
          window.__installTags.push(tag); return { ok: true, message: 'Test installer opened' };
        } };
        document.querySelector('.update-banner [data-action=install-release]').click();`);
      check(
        'updates: Settings hands the displayed tag to the installer and shows its status',
        await waitFor(
          () =>
            R(`return JSON.stringify(window.__installTags) === '["v99.0.0"]' &&
          document.querySelector('.update-banner .update-install-status').textContent === 'Test installer opened';`),
          4000,
        ),
      );
      await R(
        "document.querySelector('[data-menu=settings] .update-banner [data-action=see-release]').click(); return true",
      );
      await wait(200);
      check(
        'updates: the Settings button opens the release too',
        opened.slice(beforeBanner).includes('https://github.com/Rod-Amaral/DGGr/releases/tag/v99.0.0'),
      );
      await shot(wc, '12-update-banner');
      await toggleSettings();

      // A newer tag appears between Settings visits. Its markup must remain plain text.
      await serveRelease(R, 'v99.1.0', ['<img src=x>']);
      await toggleSettings();
      await waitFor(popupShown, 5000);
      const hostile = await R(`const d = document.querySelector('.update-dialog');
        return { title: d?.querySelector('h3')?.textContent, img: !!d?.querySelector('img'), text: d?.querySelector('li')?.textContent }`);
      check(
        'updates: reopening Settings discovers a newer release and renders its summary as text',
        hostile.title === 'DGGr 99.1.0 is out' && !hostile.img && hostile.text === '<img src=x>',
        hostile,
      );
      await R("document.querySelector('.update-dialog [data-action=later]').click(); return true");
      check('updates: “Later” closes the pop-up', !(await R("return !!document.querySelector('.update-dialog')")));
      await toggleSettings();
      await serveRelease(R, 'v99.1.0', ['Release notes after dismissal']);
      await toggleSettings();
      check(
        'updates: an acknowledged release keeps its Settings banner on the next visit',
        (await seesNotes('Release notes after dismissal')) && !(await popupShown()),
      );
      await toggleSettings();
      await serveRelease(R, 'v99.2.0', ['Soon to be withdrawn']);
      await R('await c.updates.check()');
      const showedWithdrawnRelease = await popupShown();
      await serveRelease(R, 'v99.1.0', ['Latest published release']);
      await R('await c.updates.check()');
      await toggleSettings();
      check(
        'updates: a withdrawn release closes its open notice and Settings shows the published release',
        showedWithdrawnRelease && !(await popupShown()) && (await seesNotes('Latest published release')),
      );
      await toggleSettings();
      const earlyStoreRequests = await R(`let requests = 0;
        const checker = new c.updates.constructor({ bridge: {
          appInfo: async () => ({ ...(await window.dggDesktop.appInfo()), updatesFromStore: true }),
          http: async () => { requests++; return { ok: false }; }
        } });
        await Promise.all([checker.check(), checker.check({ onReturn: true })]); return requests`);
      check('updates: early checks in a Microsoft Store copy skip GitHub', earlyStoreRequests === 0);
      // A Microsoft Store copy is updated by the Store: a newer GitHub release clears the notice and banner.
      await serveRelease(R, 'v99.3.0', ['Store copies never see this']);
      await R(`c.bridge = { ...c.bridge, appInfo: async () => ({ ...(await window.dggDesktop.appInfo()), updatesFromStore: true }) };
        await c.updates.check(); await c.updates.check()`);
      await toggleSettings();
      const storeBanner = await R(
        "return !!document.querySelector('[data-menu=settings]:not([hidden]) .update-banner:not([hidden])')",
      );
      check(
        'updates: a Microsoft Store copy shows no GitHub release pop-up or Settings banner',
        !storeBanner && !(await popupShown()),
      );
      await toggleSettings();
      await R('c.bridge = window.dggDesktop; c.updates.github = c.policies.github; await c.updates.handle(null)');
    }

    // --- several chat windows -------------------------------------------------
    {
      const { getChatWindows, openNewWindow, onSecondInstance } = ctx;
      const settingsFile = path.join(app.getPath('userData'), 'window-settings.json');
      const onDisk = () => JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      if (!win.isVisible()) win.show();
      win.focus();
      // The skin checks disconnect the first window on purpose. These checks need it live.
      if (!(await R('return c.source.isConnected()'))) {
        await R('c.reconnect(); return true');
        await waitFor(() => R('return c.source.isConnected()'), 30000);
      }
      const second = openNewWindow();
      check(
        'File › New Window opens a second chat window, saved at once',
        !!second && second !== win && getChatWindows().length === 2 && onDisk().extraWindows?.length === 1,
        { windows: getChatWindows().length, saved: onDisk().extraWindows?.length },
      );
      const wc2 = second.webContents;
      wc2.on('console-message', (event) => {
        if (event.level === 'error') {
          consoleErrors.push(`window 2 error: ${event.message}`);
          console.log(`[renderer 2 error] ${event.message}`);
        }
      });
      const R2 = (code) =>
        wc2.executeJavaScript(
          `(async () => { const c = window.__dggChat; try { ${code} } catch (e) { throw new Error(String(e && e.stack || e)); } })()`,
        );
      await waitFor(() => wc2.executeJavaScript('!!window.__dggChat'), 20000);
      await serveRelease(R2, 'v0.0.0');
      // Both real BrowserWindows use their normal release checker and Web Locks, with only the HTTP response simulated.
      const limitKey = 'dggr.fixture.multiwindow-rate-limit';
      const checkFromWindow = (page) =>
        page(`const updates = c.updates;
        if (updates.inFlight) await updates.inFlight;
        const previous = updates.github, store = updates.fromStore;
        let requests = 0;
        try {
          updates.fromStore = false;
          updates.github = new previous.constructor(async () => {
            requests++;
            return {ok:false,status:429,body:'',contentType:'',githubRateLimit:{retryAfter:'60'}};
          }, ${JSON.stringify(limitKey)});
          await updates.check();
          return requests;
        } finally { updates.github = previous; updates.fromStore = store; }`);
      await R(`localStorage.removeItem(${JSON.stringify(limitKey)});`);
      try {
        check(
          'updates: a GitHub limit in one chat window stops a check in the other',
          (await checkFromWindow(R)) === 1 && (await checkFromWindow(R2)) === 0,
        );
      } finally {
        await R(`localStorage.removeItem(${JSON.stringify(limitKey)});`);
      }
      const b1 = win.getBounds();
      const b2 = second.getBounds();
      check(
        'the new window opens next to the first one, at the same size',
        b2.x === b1.x + 32 && b2.y === b1.y + 32 && b2.width === b1.width && b2.height === b1.height,
        { b1, b2 },
      );
      const connected2 = await waitFor(
        () => R2('return c.source.isConnected() && c.mainWindow.messages.length > 20'),
        45000,
      );
      check(
        'the second window has its own chat connection and HISTORY, the first stays connected',
        connected2 && (await R('return c.source.isConnected()')),
        {
          connected2,
          window2: await R2('return { connected: c.source.isConnected(), lines: c.mainWindow.messages.length }'),
          window1: await R(
            "return { connected: c.source.isConnected(), phase: c.source.phase, bridge: Object.keys(c.bridge).join(',') }",
          ),
        },
      );

      // Independent: a line in one window, a whisper tab in the other.
      const onlyTwo = JSON.stringify({ ...user('WindowTwoOnly'), timestamp: Date.now(), data: 'only in window two' });
      await R2(`c.source.dispatchRaw(${JSON.stringify(`MSG ${onlyTwo}`)}); return true`);
      const hasLine =
        "return c.mainWindow.messages.some(m => (m.el?.textContent ?? '').includes('only in window two'))";
      const inTwo = await waitFor(() => R2(hasLine), 3000);
      const inOne = await R(hasLine);
      check('a line in one window stays in that window', inTwo && !inOne, { inTwo, inOne });
      await sim(
        `PRIVMSG ${JSON.stringify({ ...user('WindowOneWhisper'), timestamp: Date.now(), data: 'psst one', messageid: 990 })}`,
      );
      await R("c.openConversation('windowonewhisper'); return true");
      await waitFor(() => R("return c.windows.has('windowonewhisper')"), 3000);
      check(
        'tabs are per window',
        (await R("return c.windows.has('windowonewhisper')")) &&
          !(await R2("return c.windows.has('windowonewhisper')")),
      );
      await R('c.windowToFront(c.mainWindow.name); return true');

      // Own settings and skin per window; app prefs are shared. Only the main window's settings are saved.
      const showtime = await R("return c.settings.get('showtime') === true");
      check(
        'the extra window starts with the main window’s chat settings',
        (await R2("return c.isExtraWindow && c.settings.get('showtime') === true")) === showtime &&
          !(await R('return c.isExtraWindow')),
      );
      await R2(`c.set('showtime', ${!showtime}); return true`);
      await wait(400);
      check(
        'a chat setting changed in the extra window stays in that window and is not saved',
        (await R2(`return c.settings.get('showtime') === ${!showtime}`)) &&
          (await R(`return c.settings.get('showtime') === ${showtime}`)) &&
          (await R(
            `return new Map(JSON.parse(localStorage.getItem('chat.settings'))).get('showtime') === ${showtime}`,
          )),
      );
      await R2("c.set('showtime', false); return true");
      await R("c.set('showtime', true); return true");
      await wait(400);
      check(
        'a chat setting changed in the main window doesn’t change the extra window',
        (await R2("return c.settings.get('showtime') === false")) &&
          (await R("return new Map(JSON.parse(localStorage.getItem('chat.settings'))).get('showtime') === true")),
      );
      check(
        'the extra window keeps its settings after reconnecting as a guest',
        await R2(`c.source.dispatchRaw('ME null');
          return c.settings.get('showtime') === false && !c.layout.root.classList.contains('pref-showtime');`),
      );
      await R(`c.set('showtime', ${showtime}); return true`);
      await R(
        'window.__prefsSeen = []; window.dggDesktop.prefs.onChanged((p) => window.__prefsSeen.push(p)); return true',
      );
      await R2("window.dggDesktop.prefs.set('notifyWhispersTaggedOnly', true); return true");
      check(
        'an app preference changed in one window reaches the other',
        await waitFor(() => R('return window.__prefsSeen.some((p) => p.notifyWhispersTaggedOnly === true)'), 3000),
      );
      await R2("window.dggDesktop.prefs.set('notifyWhispersTaggedOnly', false); return true");
      await waitFor(() => settings().notifyWhispersTaggedOnly === false, 3000);
      const skinBefore = await R('return c.skins.active.id');
      const extraSkin = skinBefore === RESTART_SKIN ? 'default' : RESTART_SKIN;
      await R2(`c.skins.activate(${JSON.stringify(extraSkin)}); return true`);
      await wait(400);
      check(
        'a skin picked in the extra window applies there only and is not saved',
        (await R2(`return c.skins.active.id === ${JSON.stringify(extraSkin)} &&
            document.documentElement.dataset.skin === ${JSON.stringify(extraSkin)}`)) &&
          (await R(`return c.skins.active.id === ${JSON.stringify(skinBefore)}`)) &&
          settings().skin === skinBefore,
        {
          extra: await R2('return c.skins.active.id'),
          main: await R('return c.skins.active.id'),
          saved: settings().skin,
        },
      );
      await shot(wc, '13-main-window');
      await shot(wc2, '13-extra-window-own-skin');
      const mainPick = skinBefore === 'matrix-blue' ? 'matrix-red' : 'matrix-blue';
      await R(`c.skins.activate(${JSON.stringify(mainPick)}); return true`);
      await waitFor(() => settings().skin === mainPick, 3000);
      await wait(300);
      check(
        'a skin picked in the main window is saved and leaves the extra window’s skin alone',
        settings().skin === mainPick && (await R2(`return c.skins.active.id === ${JSON.stringify(extraSkin)}`)),
      );
      await R(`c.skins.activate(${JSON.stringify(skinBefore)}); return true`);
      await waitFor(() => settings().skin === skinBefore, 3000);
      const editedCopy = await R2(`
        const result = await c.skins.update((skin) => { skin.colors.accent = '#123456'; });
        return result.ok && c.skins.active.id;
      `);
      const copyInMain =
        editedCopy && (await waitFor(() => R(`return !!c.skins.get(${JSON.stringify(editedCopy)})`), 5000));
      check(
        'editing a built-in skin in an extra window saves the copy without changing the saved selection',
        copyInMain &&
          (await R2(`return c.skins.active.id === ${JSON.stringify(editedCopy)} &&
            c.skins.active.base === ${JSON.stringify(extraSkin)} && c.skins.active.colors.accent === '#123456'`)) &&
          (await R(`return c.skins.active.id === ${JSON.stringify(skinBefore)}`)) &&
          settings().skin === skinBefore,
      );
      if (copyInMain) {
        const copyId = JSON.stringify(editedCopy);
        const saved = await R(`
          const skin = c.skins.get(${copyId});
          return await c.skins.persist({ ...skin, colors: { ...skin.colors, accent: '#654321' } });
        `);
        check(
          'the edited copy stays active in the extra window and picks up changes from disk',
          saved &&
            (await waitFor(() => R2(`return c.skins.get(${copyId})?.colors.accent === '#654321'`), 5000)) &&
            (await R2(`return c.skins.active.id === ${copyId} && c.skins.active.colors.accent === '#654321'`)),
        );
      }
      if (editedCopy) await R2(`await c.skins.remove(${JSON.stringify(editedCopy)}); return true`);
      const mine = await R2('const s = await c.skins.create(); return s && s.id');
      check(
        'a skin made in the extra window is saved as a file: the main window lists it but keeps its own skin',
        !!mine &&
          (await waitFor(() => R(`return !!c.skins.get(${JSON.stringify(mine)})`), 5000)) &&
          (await R(`return c.skins.active.id === ${JSON.stringify(skinBefore)}`)) &&
          settings().skin === skinBefore,
        mine,
      );
      await R2(
        `c.skins.activate(${JSON.stringify(extraSkin)}); await c.skins.remove(${JSON.stringify(mine)}); return true`,
      );
      check(
        'a skin removed in one window is gone from the other',
        await waitFor(
          () =>
            R(`return c.skins.active.id === ${JSON.stringify(skinBefore)} && !c.skins.get(${JSON.stringify(mine)})`),
          5000,
        ),
      );

      // Both windows see every mention; one notification, and its click goes to the window that sent it.
      notes.length = 0;
      await R2(
        'window.__clicks = []; window.dggDesktop.onNotificationClick((x) => window.__clicks.push(x)); return true',
      );
      const note = { kind: 'mention', title: 'TwoWindows mentioned you', body: 'one notification please' };
      await R2(`window.dggDesktop.notify(${JSON.stringify(note)}); return true`);
      await R(`window.dggDesktop.notify(${JSON.stringify(note)}); return true`);
      await wait(400);
      check('the same notification from both windows shows once', notes.length === 1, notes.length);
      win.focus();
      notes[0]?.onClick();
      check(
        'clicking it goes to the window that sent it',
        await waitFor(() => R2('return window.__clicks.length === 1'), 3000),
      );

      // Starting the app again opens another window; start-at-login doesn't.
      onSecondInstance(['--hidden']);
      check('a second start with --hidden opens nothing', getChatWindows().length === 2);
      onSecondInstance([]);
      const third = getChatWindows()[2];
      check('a second start while every window is open opens another one', getChatWindows().length === 3 && !!third);
      const wc3 = third.webContents;
      await waitFor(() => wc3.executeJavaScript('!!window.__dggChat'), 20000);
      await waitFor(() => wc3.executeJavaScript('window.__dggChat.skins.isLoaded'), 5000);
      check(
        'a new extra window starts with the main window’s saved settings and skin, not another extra window’s',
        await wc3.executeJavaScript(`(() => { const c = window.__dggChat;
          return c.isExtraWindow && c.settings.get('showtime') === ${showtime} && c.skins.active.id === ${JSON.stringify(skinBefore)}; })()`),
      );
      third.close();
      await waitFor(() => third.isDestroyed(), 3000);
      check(
        'closing an extra window closes it for good (not to the tray)',
        third.isDestroyed() && getChatWindows().length === 2 && onDisk().extraWindows?.length === 1,
      );
      win.close();
      await waitFor(() => !win.isVisible(), 3000);
      check(
        'closing the main window hides it to the tray while the extra window stays',
        !win.isDestroyed() && !win.isVisible() && second.isVisible() && getChatWindows().length === 2,
      );
      onSecondInstance([]);
      check(
        'a second start brings back the main window from the tray first',
        win.isVisible() && getChatWindows().length === 2,
      );

      second.close();
      await waitFor(() => second.isDestroyed(), 3000);
      check(
        'closing the second window leaves the first connected and the app running',
        second.isDestroyed() &&
          !win.isDestroyed() &&
          getChatWindows().length === 1 &&
          (await R('return c.source.isConnected()')),
      );
      check(
        'the closed window is no longer in the saved set',
        settings().extraWindows.length === 0 && onDisk().extraWindows?.length === 0,
      );
    }

    // --- security --------------------------------------------------------------
    const blocked = await R("return (await window.dggDesktop.http({ url: 'https://example.com/' })).body");
    check('HTTP proxy refuses non-allowlisted hosts', blocked === 'blocked', blocked);
    const noNode = await R("return typeof require === 'undefined' && typeof process === 'undefined'");
    check('renderer has no Node.js access', noNode);

    await shot(wc, '7-final');
    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots in ${outDir}`);
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
    app.exit(failed.length ? 1 : 0);
  })().catch((err) => {
    console.error('SELFTEST CRASHED', err);
    app.exit(2);
  });
};

// ---------------------------------------------------------------------------
// Restart test: phase 1 saves credentials and quits through the real quit
// path; phase 2 (same profile) checks what survived and how the app reacts.
// ---------------------------------------------------------------------------

const FAKE_KEY = 'z'.repeat(40);

function restartPhase(ctx, phase, googleCalls) {
  const { app, background, getMainWindow, getChatWindows, onSecondInstance, openNewWindow, dggSession, settings } = ctx;
  const { Menu, screen } = require('electron');
  const settingsOnDisk = () =>
    JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'window-settings.json'), 'utf8'));
  const windowsOnDisk = () => settingsOnDisk().extraWindows;
  // Keep the small rectangle inside the primary display. Multiples of 16 DIPs land on whole physical
  // pixels at the usual Windows scales, so exact comparisons measure persistence across the restart.
  const secondBounds = () => {
    const a = screen.getPrimaryDisplay().workArea;
    return { x: a.x + 64, y: a.y + 48, width: 304, height: 384 };
  };
  const sameBounds = (got, want) =>
    got?.x === want.x && got.y === want.y && got.width === want.width && got.height === want.height;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, timeout = 30000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try {
        if (await fn()) return true;
      } catch {
        /* retry */
      }
      await wait(250);
    }
    return false;
  };
  let failed = 0;
  const check = (name, ok, info) => {
    if (!ok) failed += 1;
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  [${phase}] ${name}${info === undefined ? '' : `  ->  ${JSON.stringify(info)}`}`,
    );
  };

  (async () => {
    if (phase === 'startup-hidden') {
      const windows = getChatWindows();
      check('both saved windows were created', windows.length === 2, windows.length);
      if (background().tray) {
        check(
          'saved maximized windows start hidden',
          windows.every((win) => !win.isVisible()),
        );
        onSecondInstance([]);
      }
      check(
        'both saved windows are maximized when shown',
        await waitFor(() => windows.every((win) => win.isVisible() && win.isMaximized()), 7000),
      );
      for (let i = windows.length; i < 8; i++) openNewWindow();
      check('eight chat windows can be opened', getChatWindows().length === 8);
      settings().closeToTray = false;
      getMainWindow().close();
      check(
        'seven extra windows leave a slot for the closed main window',
        (await waitFor(() => !getMainWindow(), 3000)) &&
          getChatWindows().length === 7 &&
          openNewWindow() === null &&
          windowsOnDisk()?.length === 7,
      );
      onSecondInstance([]);
      check(
        'reopening the main window retains all extras within the eight-window limit',
        !!getMainWindow() && getChatWindows().length === 8 && windowsOnDisk()?.length === 7,
      );
      app.exit(failed ? 1 : 0);
      return;
    }
    const wc = getMainWindow().webContents;
    const R = (code) => wc.executeJavaScript(`(async () => { const c = window.__dggChat; ${code} })()`);
    await waitFor(() => wc.executeJavaScript('!!window.__dggChat'));
    await serveRelease(R, 'v0.0.0');
    if (phase === 'restart-3') {
      if (!ctx.youtubeChatCompiled) await youtubeBuild.checkLegacyRemoval(R, app, check, waitFor, googleCalls, true);
      const applied = await waitFor(
        () =>
          R(`const skin = c.skins.active;
          const style = getComputedStyle(document.documentElement);
          return c.skins.isLoaded && skin.id === ${JSON.stringify(RESTART_SKIN)} && style.colorScheme === 'light' &&
            style.getPropertyValue('--accent').trim() === skin.colors.accent;`),
        5000,
      );
      check(
        'the selected accent skin and its palette survived the restart',
        applied && settings().skin === RESTART_SKIN,
      );
      check(
        'a window closed before quitting does not come back',
        getChatWindows().length === 1,
        getChatWindows().length,
      );
      app.exit(failed ? 1 : 0);
      return;
    }
    const ses = dggSession();
    if (phase === 'restart-1') {
      check('both published policies and their notice are saved for restart', await preparePolicyRestart(R));
      const base = { url: 'https://www.destiny.gg', domain: '.destiny.gg', path: '/', secure: true, httpOnly: true };
      await ses.cookies.set({ ...base, name: 'authtoken', value: FAKE_KEY, expirationDate: Date.now() / 1000 + 86400 });
      await ses.cookies.set({ ...base, name: 'sid', value: 'temporary-session' }); // session cookie, no expiry
      await ses.cookies.flushStore();
      check('saved a login key', (await R('return await window.dggDesktop.auth.savedLogin()')) === 'key');
      // User preferences: an app pref (upload site), a notification toggle and a chat setting.
      await R(
        "window.dggDesktop.prefs.setUploadHost('imgur'); window.dggDesktop.prefs.setLitterboxExpiry('72h'); window.dggDesktop.prefs.set('notifyWhispers', false); window.dggDesktop.prefs.set('notifyMentionsTaggedOnly', true); c.set('showtime', true); return true",
      );
      // Power-user chats and one of the user's own keys (fake): both must survive.
      await R(
        "window.dggDesktop.prefs.setExternalChats({ powerUser: true, kick: { show: true, send: false, mode: 'channel', channel: 'destiny', startNgrok: true, ngrokPath: 'C:/DGGrSelftest/ngrok.exe' }, youtube: { show: false, send: false, mode: 'mine', stream: 'dQw4w9WgXcQ', pollSeconds: 20 }, sendTarget: 'all', shortcuts: { nextChat: 'F8', allChats: '' } }); return true",
      );
      check(
        'saved a Kick client ID (fake)',
        await R("return await window.dggDesktop.externalChats.setKey('kickClientId', 'selftest-not-a-real-id')"),
      );
      if (ctx.youtubeChatCompiled)
        check(
          'saved a YouTube API key in the source build (fake)',
          await R("return await window.dggDesktop.externalChats.setKey('youtubeApiKey', 'selftest-not-a-real-key')"),
        );
      await waitFor(
        () =>
          settings().externalChats.powerUser === true &&
          settings().uploadHost === 'imgur' &&
          settings().litterboxExpiry === '72h' &&
          settings().notifyWhispers === false,
        5000,
      );
      await require('./test-kick-mutes.cjs').prepare({ R, check, waitFor, settingsOnDisk });
      const onDisk = settingsOnDisk();
      check(
        'changed preferences are written to disk at once',
        onDisk.uploadHost === 'imgur' && onDisk.litterboxExpiry === '72h' && onDisk.notifyWhispers === false,
        {
          uploadHost: onDisk.uploadHost,
          litterboxExpiry: onDisk.litterboxExpiry,
          notifyWhispers: onDisk.notifyWhispers,
        },
      );
      // A skin of the user's own, in use: its file and the choice must survive.
      await waitFor(() => R('return c.skins.isLoaded'), 5000);
      const legacyPath = path.join(__dirname, '../test/fixtures/skins/v1-3.1.0.dggr-skin.json');
      const exportedPath = path.join(app.getPath('userData'), 'exported.dggr-skin.json');
      const imagePath = path.join(app.getPath('userData'), 'two-frames.webp');
      fs.writeFileSync(imagePath, Buffer.from(animations.webp.split(',')[1], 'base64'));
      const open = dialog.showOpenDialog;
      const save = dialog.showSaveDialog;
      let mySkin;
      try {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [legacyPath] });
        let suggestedName;
        dialog.showSaveDialog = async (_window, options) => {
          suggestedName = options.defaultPath;
          return { canceled: false, filePath: exportedPath };
        };
        await R(`c.menus.get('skins').show();
          document.querySelector('[data-menu=skins] [title="Add a skin from a file"]').click();`);
        await waitFor(() => R('return !c.skins.isBuiltin(c.skins.active.id)'), 5000);
        mySkin = await R('return c.skins.active.id');
        const latest = await R("return c.skins.get('default').version");
        const exported = await R('return c.skins.exportSkin(c.skins.active.id)');
        const upgraded = exported && JSON.parse(fs.readFileSync(exportedPath, 'utf8'));
        const legacy = JSON.parse(fs.readFileSync(legacyPath, 'utf8'));
        check(
          'an imported v1 skin exports in the current format',
          upgraded &&
            upgraded.version === latest &&
            upgraded.id !== legacy.id &&
            upgraded.name === legacy.name &&
            upgraded.text.emotesAsText === null,
        );

        const exportedReservedName = await R(`
          c.skins.rename(c.skins.active.id, 'CON');
          return await c.skins.exportSkin(c.skins.active.id);
        `);
        check(
          'a skin named CON exports with a usable file name',
          exportedReservedName && suggestedName === '_CON.dggr-skin.json',
          suggestedName,
        );

        await R(`await c.skins.update((s) => { s.background.kind = 'none'; s.background.image = null;
          s.colors.accent = '#123456'; s.names.self = { color: '#abcdef', color2: null, effect: 'glow', halo: null };
          s.text.emoteTint = '#ffb000'; });`);
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [imagePath] });
        await R(`document.querySelector('[data-menu=skins] [data-section=background]').click();
          document.querySelector('[data-name=bg-kind] [data-value=image]').click();`);
        const animated = await waitFor(
          () => R(`return c.skins.active.background.image === ${JSON.stringify(animations.webp)}`),
          5000,
        );
        check(
          'the background picker keeps both WebP frames through export',
          animated &&
            (await R('return c.skins.exportSkin(c.skins.active.id)')) &&
            JSON.parse(fs.readFileSync(exportedPath, 'utf8')).background.image === animations.webp,
        );
        wc.debugger.attach();
        try {
          const art = () => R("return getComputedStyle(document.querySelector('.skin-bg-art')).backgroundImage");
          const motion = (value) =>
            wc.debugger.sendCommand('Emulation.setEmulatedMedia', {
              features: [{ name: 'prefers-reduced-motion', value }],
            });
          await motion('reduce');
          check('the imported motion opt-out keeps the animation playing', (await art()).includes(animations.webp));
          await R(`document.querySelector('[data-menu=skins] [data-section=text]').click();
            document.querySelector('input[name=skin-reduced-motion]').click();`);
          check(
            'reduced motion shows a still background frame',
            await waitFor(async () => (await art()).includes('blob:'), 5000),
          );
          await motion('no-preference');
          check(
            'the background animates again when reduced motion turns off',
            await waitFor(async () => (await art()).includes(animations.webp), 5000),
          );
        } finally {
          wc.debugger.detach();
        }
      } finally {
        dialog.showOpenDialog = open;
        dialog.showSaveDialog = save;
      }
      await waitFor(() => settings().skin === mySkin, 5000);
      await R(
        "window.dggDesktop.prefs.set('emotesAsText', true); window.dggDesktop.prefs.set('pasteUpload', true); window.dggDesktop.prefs.setReleaseNotified('v99.0.0'); return true",
      );
      await waitFor(() => settings().emotesAsText === true && settings().pasteUpload === true, 3000);
      const skinOnDisk = JSON.parse(
        fs.readFileSync(path.join(app.getPath('userData'), 'window-settings.json'), 'utf8'),
      ).skin;
      const skinFile = path.join(app.getPath('userData'), 'skins', `${mySkin}.json`);
      await waitFor(
        () => fs.existsSync(skinFile) && JSON.parse(fs.readFileSync(skinFile, 'utf8')).colors.accent === '#123456',
        3000,
      );
      check(
        'the chosen skin and its file are written to disk at once',
        skinOnDisk === mySkin && JSON.parse(fs.readFileSync(skinFile, 'utf8')).colors.accent === '#123456',
        { skinOnDisk, mySkin },
      );
      check(
        'pressing Enter commits a custom highlight immediately',
        await R(`
          const field = document.querySelector('[data-menu=settings] textarea[name=customhighlight]');
          field.value = 'highlight before quit';
          field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
          return new Map(JSON.parse(localStorage.getItem('chat.settings'))).get('customhighlight')?.[0] === field.value;
        `),
      );
      // A second chat window, moved and resized: it must come back where it was.
      const second = openNewWindow();
      check('a second window is saved at once', !!second && windowsOnDisk()?.length === 1);
      await waitFor(() => second.webContents.executeJavaScript('!!window.__dggChat'), 20000);
      const small = secondBounds();
      second.setBounds(small);
      check(
        'the resized extra window is saved at its small size and position',
        await waitFor(() => sameBounds(windowsOnDisk()?.[0]?.bounds, small), 3000),
        { got: windowsOnDisk()?.[0]?.bounds, want: small },
      );
      // Its own setting and skin: they must not be saved, nor change the main window's.
      await waitFor(() => second.webContents.executeJavaScript('window.__dggChat.skins.isLoaded'), 5000);
      await second.webContents.executeJavaScript(
        "window.__dggChat.set('showtime', false); window.__dggChat.skins.activate('" + RESTART_SKIN + "'); true",
      );
      await wait(500);
      check(
        'the extra window’s setting and skin are not saved',
        settings().skin === mySkin && (await R("return c.settings.get('showtime') === true")),
        { saved: settings().skin, mySkin },
      );
      // Check each menu action before any other save could flush the preference.
      const viewItems = Menu.getApplicationMenu()?.items.find((item) => item.label === 'View')?.submenu?.items;
      const clickView = (label) =>
        viewItems?.find((item) => item.label.startsWith(label))?.click({}, getMainWindow(), wc);
      clickView('Always on Top');
      check('Always on Top is saved at once', settingsOnDisk().alwaysOnTop === true);
      if (process.platform !== 'darwin') {
        clickView('Hide Menu Bar');
        check('Hide Menu Bar is saved at once', settingsOnDisk().hideMenuBar === true);
      }
      clickView('Zoom In');
      check('Zoom In is saved at once', settingsOnDisk().zoomFactor === 1.1);
      // Quit like the user would (File/tray "Quit"): must exit, not hide to the tray.
      if (failed) {
        app.exit(1);
        return;
      }
      if (!ctx.youtubeChatCompiled) {
        // The next process opens an older install that had YouTube chat enabled.
        settings().externalChats.youtube = {
          show: true,
          send: true,
          mode: 'stream',
          stream: youtubeBuild.VIDEO,
          pollSeconds: 20,
        };
        await youtubeBuild.seedLegacy(app, false);
      }
      app.quit();
      setTimeout(() => {
        console.log('FAIL  [restart-1] app did not quit');
        app.exit(1);
      }, 10000);
      return;
    }
    // restart-2
    check('both policies survive restart without another request or notice', await verifyPolicyRestart(R));
    const reopened = getChatWindows();
    const want = secondBounds();
    const got = reopened[1]?.getBounds();
    check(
      'both chat windows came back, with the second window retaining its small size and position',
      reopened.length === 2 && sameBounds(got, want),
      { windows: reopened.length, got, want },
    );
    check('Always on Top survived the restart', settings().alwaysOnTop && getMainWindow().isAlwaysOnTop());
    if (process.platform !== 'darwin')
      check('Hide Menu Bar survived the restart', settings().hideMenuBar && !getMainWindow().isMenuBarVisible());
    check('Zoom survived the restart', Math.abs(wc.getZoomFactor() - 1.1) < 0.001);
    check(
      'the reopened second window runs the chat',
      !!reopened[1] && (await waitFor(() => reopened[1].webContents.executeJavaScript('!!window.__dggChat'), 20000)),
    );
    await waitFor(() => reopened[1].webContents.executeJavaScript('window.__dggChat.skins.isLoaded'), 5000);
    check(
      'the reopened extra window has the main window’s saved setting and skin, not its own from before',
      await reopened[1].webContents.executeJavaScript(`(() => { const c = window.__dggChat;
        return c.isExtraWindow && c.settings.get('showtime') === true && c.skins.active.id === ${JSON.stringify(settings().skin)}; })()`),
    );
    const otherR = (code) =>
      reopened[1].webContents.executeJavaScript(`(async () => { const c = window.__dggChat; ${code} })()`);
    await require('./test-kick-mutes.cjs').verify({ R, otherR, check, waitFor, deliver: ctx.deliverExternalMessages });
    reopened[1]?.close();
    await waitFor(() => getChatWindows().length === 1, 3000);
    check('closing it removes it from the saved set at once', windowsOnDisk()?.length === 0);
    const key = await ses.cookies.get({ name: 'authtoken' });
    const sid = await ses.cookies.get({ name: 'sid' });
    check('login key survived the restart', key.length === 1 && key[0].value === FAKE_KEY, key.length);
    check('temporary session cookie did not survive', !sid.some((c) => c.value === 'temporary-session'), sid.length);
    check('app knows a login key is saved', (await R('return await window.dggDesktop.auth.savedLogin()')) === 'key');
    const warned = await waitFor(() =>
      R("return c.mainWindow.messages.some(m => /saved login key wasn't accepted/.test(m.message))"),
    );
    check('an unaccepted saved key is reported (fake key -> guest)', warned);
    check('and the login prompt opens', await R("return !document.getElementById('chat-login-screen').hidden"));
    const prefs = await R('return await window.dggDesktop.prefs.get()');
    check(
      'upload site survived the restart',
      settings().uploadHost === 'imgur' && prefs.uploadHost === 'imgur',
      prefs.uploadHost,
    );
    check(
      'power-user chats and the saved key survived the restart',
      prefs.externalChats?.powerUser === true &&
        prefs.externalChats.kick.show === true &&
        prefs.externalChats.kick.channel === 'destiny' &&
        prefs.externalChats.kick.startNgrok === true &&
        prefs.externalChats.kick.ngrokPath === 'C:/DGGrSelftest/ngrok.exe' &&
        prefs.externalChats.youtube.stream === (ctx.youtubeChatCompiled ? 'dQw4w9WgXcQ' : youtubeBuild.VIDEO) &&
        prefs.externalChats.youtube.pollSeconds === 20 &&
        prefs.externalChats.youtube.mode === (ctx.youtubeChatCompiled ? 'mine' : 'stream') &&
        prefs.externalChats.youtube.show === !ctx.youtubeChatCompiled &&
        prefs.externalChats.sendTarget === 'all' &&
        prefs.externalChats.shortcuts?.nextChat === 'F8' &&
        prefs.externalChats.shortcuts?.allChats === '' &&
        prefs.externalKeysSaved?.includes('kickClientId') &&
        prefs.externalKeysSaved.includes('youtubeApiKey') &&
        (await R("return document.getElementById('app').classList.contains('chat-multi-source')")),
      { externalChats: prefs.externalChats, keys: prefs.externalKeysSaved },
    );
    if (!ctx.youtubeChatCompiled) await youtubeBuild.checkLegacyRemoval(R, app, check, waitFor, googleCalls, false);
    // "Start ngrok with DGGr" acts at startup too (here: the fake path, so no real ngrok runs).
    const ngrokAtStart = await R('return await window.dggDesktop.externalChats.ngrokStatus()');
    check(
      'Start ngrok with DGGr: at startup DGGr tries to start ngrok and says what happened',
      ngrokAtStart?.state === 'error' && /no ngrok at the path/.test(ngrokAtStart.detail),
      ngrokAtStart,
    );
    // Kick is on with a channel but no Kick keys: the status must say so right from the start.
    const startStatus = await R('return await window.dggDesktop.externalChats.status()');
    check(
      'power-user chats: at startup, a chat that can’t start says what’s missing',
      startStatus.some(
        (st) => st.source === 'kick' && st.state === 'off' && /Add your Kick client ID and secret/.test(st.detail),
      ),
      startStatus,
    );
    check(
      'notification preferences survived the restart',
      prefs.notifyWhispers === false && prefs.notifyMentionsTaggedOnly === true,
    );
    check(
      'Litterbox expiry survived the restart',
      settings().litterboxExpiry === '72h' && prefs.litterboxExpiry === '72h',
      prefs.litterboxExpiry,
    );
    check('chat setting survived the restart', (await R("return c.settings.get('showtime')")) === true);
    check(
      'custom highlight survived the immediate quit',
      await R("return c.list('customhighlight').includes('highlight before quit')"),
    );
    await waitFor(() => R('return c.skins.isLoaded'), 5000);
    const skinAfter = await R(
      "const s = c.skins.active; return { id: s.id, accent: s.colors.accent, self: s.names.self && s.names.self.effect, tint: s.text.emoteTint, css: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() }",
    );
    check('"Upload pasted images and videos" survived the restart', prefs.pasteUpload === true, prefs.pasteUpload);
    check(
      'the release the pop-up was shown for survived the restart',
      prefs.releaseNotified === 'v99.0.0',
      prefs.releaseNotified,
    );
    check(
      '"Show emotes as text" survived the restart',
      prefs.emotesAsText === true &&
        (await waitFor(() => R("return document.getElementById('app').classList.contains('emotes-as-text')"), 5000)),
    );
    check(
      'the skin in use and its changes survived the restart',
      skinAfter.id === settings().skin &&
        /^skin-/.test(skinAfter.id) &&
        skinAfter.accent === '#123456' &&
        skinAfter.self === 'glow' &&
        skinAfter.tint === '#ffb000' &&
        skinAfter.css === '#123456',
      skinAfter,
    );
    check(
      'the animated background survived the restart',
      await R(`return c.skins.active.background.kind === 'image' &&
      c.skins.active.background.image === ${JSON.stringify(animations.webp)}`),
    );
    await R("document.querySelector('[data-tool=settings]').click(); return true");
    await waitFor(
      () => R("return document.querySelector('[data-menu=settings] select[name=app-uploadHost]').value === 'imgur'"),
      5000,
    );
    check(
      'Settings shows the saved upload site after the restart',
      (await R("return document.querySelector('[data-menu=settings] select[name=app-uploadHost]').value")) === 'imgur',
    );
    await R(`const select = document.querySelector('[data-menu=settings] select[name=app-skin]');
      select.value = ${JSON.stringify(RESTART_SKIN)};
      select.dispatchEvent(new Event('change'));`);
    check(
      'the built-in accent skin is selected and saved before quitting',
      await waitFor(
        () => settings().skin === RESTART_SKIN && R(`return c.skins.active.id === ${JSON.stringify(RESTART_SKIN)}`),
        5000,
      ),
    );
    if (!ctx.youtubeChatCompiled && !failed) {
      await R('c.bridge.prefs.setExternalChats({ ...c.externalChats, powerUser: false });');
      check(
        'the token-only upgrade also works with Power user switched off',
        await waitFor(() => settingsOnDisk().externalChats.powerUser === false, 3000),
      );
      await youtubeBuild.seedLegacy(app, true);
    }
    app.exit(failed ? 1 : 0);
  })().catch((err) => {
    console.error('SELFTEST CRASHED', err);
    app.exit(2);
  });
}
