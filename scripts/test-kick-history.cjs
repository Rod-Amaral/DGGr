'use strict';

// Guest-only. Run before the suite saves Kick credentials. The lifecycle controls exercise real
// IPC, while synthetic messages arrive from the test process and the renderer clock models sleep.
module.exports = async function checkKickHistory({ R, wc, check, waitFor, win }) {
  const age = 24 * 60 * 60 * 1000;
  const message = (id, timestamp = Date.now(), channel = 'fixture') => ({
    source: 'kick',
    id,
    channel,
    user: { name: 'TestViewer' },
    text: 'Kick retention fixture',
    timestamp,
  });
  const inject = (m) => wc.send('dgg:external-message', m);
  const has = (id) => R(`return c.mainWindow.messages.some(m => m.md5 === ${JSON.stringify('kick:' + id)})`);
  const cleared = async (id) => waitFor(async () => !(await has(id)), 3000);
  const present = async (id) => waitFor(() => has(id), 3000);
  const getChats = 'return (await c.bridge.prefs.get()).externalChats';
  const setChats = (value) => R(`c.bridge.prefs.setExternalChats(${JSON.stringify(value)})`);
  const saved = await R(getChats);
  const wasVisible = win.isVisible();
  const settingsVisible = await R("return c.menus.get('settings').visible");
  try {
    inject(message('bad-channel', Date.now(), '../bad'));
    inject(message('too-old', Date.now() - age));
    inject({ ...message('fresh'), text: 'https://youtu.be/TestStream1' });
    check(
      'Kick drops already-expired entries and unsafe broadcaster slugs',
      (await present('fresh')) && !(await has('too-old')) && !(await has('bad-channel')),
    );
    win.hide();
    inject(message('expires-in-tray', Date.now() - age + 1800));
    check(
      'Kick chat expires while the window is hidden and no new messages arrive',
      (await present('expires-in-tray')) && (await cleared('expires-in-tray')) && (await has('fresh')),
    );
    const previewReady = await R(`const line = c.mainWindow.messages.find(m => m.md5 === 'kick:fresh');
      c.mainWindow.keep(line);
      const old = c.api.youtubeOEmbed;
      c.api.youtubeOEmbed = async () => ({ title: 'Local Kick preview', author_name: 'Fixture' });
      try {
        line.el.querySelector('.text a').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        return document.querySelector('.link-preview-tip:not([hidden]) strong')?.textContent === 'Local Kick preview';
      } finally { c.api.youtubeOEmbed = old; }`);
    await R('window.__kickTestNow = Date.now; Date.now = () => window.__kickTestNow() + 86401000');
    try {
      require('electron').powerMonitor.emit('resume');
      check(
        'resuming a sleeping app releases expired Kick entries, held notification references and the hovered preview',
        previewReady &&
          (await cleared('fresh')) &&
          (await R(`const tip = document.querySelector('.link-preview-tip');
          return !c.mainWindow.kept.some(m => m.md5 === 'kick:fresh') && tip.hidden && !tip.hasChildNodes();`)),
      );
    } finally {
      await R('Date.now = window.__kickTestNow; delete window.__kickTestNow;');
    }
    if (wasVisible) win.show();

    for (const action of ['signOut', 'removeKeys', 'disableKick', 'disablePowerUser']) {
      const muteId = 781230;
      await R(`return c.bridge.externalChats.setKickMute(${muteId}, 'Retained sender')`);
      inject(message(action));
      const hadMessage = await present(action);
      if (action === 'signOut' || action === 'removeKeys') {
        await R(`return await c.bridge.externalChats.${action}('kick')`);
      } else {
        const next =
          action === 'disableKick'
            ? { ...saved, kick: { ...saved.kick, show: false } }
            : { ...saved, powerUser: false };
        await setChats(next);
      }
      check(
        'local ' + action + ' releases the displayed Kick row and its id',
        hadMessage &&
          (await cleared(action)) &&
          (await R(
            "return !document.querySelector('.msg-source-kick') && !c.mainWindow.lastmessage?.md5?.startsWith('kick:')",
          )),
      );
      const mutes = await R('return (await c.bridge.prefs.get()).kickMutes');
      const shouldRetain = action === 'disableKick' || action === 'disablePowerUser';
      check(
        'local ' + action + (shouldRetain ? ' retains' : ' clears') + ' the saved Kick mute',
        mutes.some((entry) => entry.id === muteId) === shouldRetain,
      );
      if (shouldRetain) {
        await R("c.menus.get('settings').show();");
        const removed = await waitFor(
          () =>
            R(`const button = document.querySelector('[data-kick-unmute="${muteId}"]');
          if (!button || button.closest('[hidden]')) return false;
          button.click(); return true;`),
          3000,
        );
        check(
          'Kick mutes can be removed in Settings with ' + action,
          removed &&
            (await waitFor(
              async () =>
                (await R('return (await c.bridge.prefs.get()).kickMutes')).every((entry) => entry.id !== muteId),
              3000,
            )),
        );
      }
      await setChats(saved);
      await waitFor(() => R('return c.externalChats.powerUser && c.externalChats.kick.show'), 3000);
    }
    // A reply to a locally initiated send can finish after the user has cleared Kick credentials.
    const preserved = await R(getChats);
    const stale = await R(`const bridge = c.bridge;
      let complete;
      c.bridge = { ...bridge, externalChats: { ...bridge.externalChats, send: () => new Promise(resolve => { complete = resolve; }) } };
      try {
        const pending = c.sendExternal(['kick'], 'local-only');
        let unsubscribe;
        const cleared = new Promise(resolve => { unsubscribe = bridge.externalChats.onKickHistory(action => {
          if (action === 'clear') resolve(true);
        }); });
        try {
          await bridge.externalChats.signOut('kick');
          const observed = await Promise.race([cleared, new Promise(resolve => setTimeout(() => resolve(false), 3000))]);
          if (!observed) throw new Error('Expected the main process to clear Kick history');
        } finally { unsubscribe(); }
        complete({ ok: true, message: ${JSON.stringify(message('stale-reply'))} });
        await pending;
        return c.mainWindow.messages.some(m => m.md5 === 'kick:stale-reply');
      } finally { c.bridge = bridge; }`);
    check('a delayed Kick send response cannot restore history after sign-out', !stale && preserved.kick.show);
  } finally {
    if (!settingsVisible) await R("c.menus.get('settings').hide();");
    if (wasVisible) win.show();
    await setChats(saved);
  }
};
