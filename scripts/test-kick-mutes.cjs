'use strict';

// All messages here originate in the test process and go through the ordinary display/mute paths.
const savedId = 872001;
const secondId = 872002;
const sender = 'KickFixture';
const message = (id, userId, name = sender, channel = 'fixture') => ({
  source: 'kick',
  id: 'mute-test-' + id,
  channel,
  user: { id: userId, name },
  text: 'Local mute test',
  timestamp: Date.now(),
});
const row = (id) => `c.mainWindow.messages.find(m => m.md5 === ${JSON.stringify('kick:mute-test-' + id)})`;
const ready = 'return c.externalChats.powerUser && c.externalChats.kick.show';
const getMutes = 'return (await c.bridge.prefs.get()).kickMutes';
const unmuteButton = (id) => `document.querySelector('[data-kick-unmute="${id}"]')`;

// Exercise both pointer entry points, even when the real window is small or scrolled.
async function muteFromRow(R, messageId, selector) {
  return R(`const row = ${row(messageId)}.el;
    row.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, button: 2, clientX: 50, clientY: 50
    }));
    const menu = c.menus.get('message-actions');
    const choices = [...menu.body.querySelectorAll('[role=menuitem]')].filter(el => el.getClientRects().length);
    const mute = choices.find(el => el.textContent === 'Mute in DGGr');
    if (!menu.visible || !mute || c.menus.get('user-info').visible ||
        !choices.some(el => el.textContent === 'Report on Kick') || choices.length !== 2) return false;
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'End' }));
    const focused = document.activeElement === mute;
    mute.click(); return focused && !menu.visible;`);
}

exports.prepare = async function prepare({ R, check, waitFor, settingsOnDisk }) {
  await waitFor(() => R(ready), 5000);
  const added = await R(`return c.addExternalMessage(${JSON.stringify(message('saved', savedId))})`);
  const clicked = added && (await muteFromRow(R, 'saved', '.text'));
  check(
    'muting a Kick sender immediately removes the row and saves only the ID and name',
    added &&
      clicked &&
      (await waitFor(
        async () =>
          JSON.stringify(settingsOnDisk().kickMutes) === JSON.stringify([{ id: savedId, name: sender }]) &&
          (await R(`return !${row('saved')}`)),
        5000,
      )),
  );
};

exports.verify = async function verify({ R, otherR, check, waitFor, deliver }) {
  const windows = [R, otherR];
  const both = async (code) => (await Promise.all(windows.map((run) => run(code)))).every(Boolean);
  await waitFor(() => both(ready), 5000);
  check(
    'both restarted windows have the saved Kick mute',
    await both(
      `return (await c.bridge.prefs.get()).kickMutes.some(m => m.id === ${savedId} && m.name === ${JSON.stringify(sender)})`,
    ),
  );
  const readIpc = `window.__kickMuteEvents = [];
    window.__stopKickMuteTest = c.bridge.externalChats.onMessage(m => {
      if (m.id.startsWith('mute-test-')) window.__kickMuteEvents.push(m.id);
    }); return true;`;
  try {
    await both(readIpc);
    deliver([message('renamed', savedId, 'Renamed'), message('namesake', secondId)]);
    check(
      'the main process filters muted Kick sender IDs across names and still delivers another sender with the same name',
      (await waitFor(
        () => both(`return window.__kickMuteEvents.includes('mute-test-namesake') && !!${row('namesake')}`),
        5000,
      )) && (await both(`return !window.__kickMuteEvents.includes('mute-test-renamed') && !${row('renamed')}`)),
    );
    const local = message('local-stale', savedId, 'Renamed', 'other');
    check(
      'replayed renderer messages from a muted Kick ID are rejected in another channel',
      await both(`return !c.addExternalMessage(${JSON.stringify(local)}) && !${row('local-stale')}`),
    );
    deliver([message('other-channel', secondId, sender, 'other'), message('keep', secondId + 1, 'OtherFixture')]);
    await waitFor(() => both(`return !!${row('other-channel')} && !!${row('keep')}`), 5000);
    await both(`c.mainWindow.keep(${row('namesake')}); return true;`);
    const clicked = await muteFromRow(otherR, 'namesake', '.user');
    check(
      'muting from an extra window clears that sender across channels, including kept references, in both windows',
      clicked &&
        (await waitFor(
          () =>
            both(`return !${row('namesake')} && !${row('other-channel')} &&
        !!${row('keep')} && !c.menus.get('message-actions').visible && !c.mainWindow.kept.some(m => m.md5 === 'kick:mute-test-namesake')`),
          5000,
        )),
    );
    const invalid = await R(`return await c.bridge.externalChats.setKickMute(-1, 'Invalid')`);
    const mutes = await R(getMutes);
    check(
      'concurrent window preferences retain the original sender and reject malformed IDs',
      !invalid && mutes.some((m) => m.id === savedId) && mutes.some((m) => m.id === secondId),
    );
    await R(`c.menus.get('settings').show(); const button = ${unmuteButton(secondId)};
      if (!button) throw Error('Missing Kick unmute control'); button.click();`);
    await waitFor(() => both(`return !${unmuteButton(secondId)}`), 5000);
    deliver([message('after-unmute', secondId)]);
    check(
      'unmuting in Settings admits new Kick messages in both windows and leaves old messages removed',
      await waitFor(
        () => both(`return !!${row('after-unmute')} && !${row('namesake')} && !!${unmuteButton(savedId)}`),
        5000,
      ),
    );
  } finally {
    await both(
      'window.__stopKickMuteTest?.(); delete window.__kickMuteEvents; delete window.__stopKickMuteTest; return true;',
    );
    await R(`c.menus.get('settings').hide(); await c.bridge.externalChats.setKickMute(${savedId}, null);
      await c.bridge.externalChats.setKickMute(${secondId}, null);`);
  }
};
