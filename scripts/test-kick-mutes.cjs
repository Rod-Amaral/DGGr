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
const muteButton = (id) => `document.querySelector('[data-kick-mute="${id}"]')`;
const unmuteButton = (id) => `document.querySelector('[data-kick-unmute="${id}"]')`;

exports.prepare = async function prepare({ R, check, waitFor, settingsOnDisk }) {
  await waitFor(() => R(ready), 5000);
  const added = await R(`return c.addExternalMessage(${JSON.stringify(message('saved', savedId))})`);
  const clicked = await R(`const button = ${muteButton(savedId)}; if (!button) return false;
    button.click(); return button.getAttribute('aria-label') === 'Mute KickFixture in DGGr';`);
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
    await otherR(`const button = ${muteButton(secondId)}; button.click();`);
    check(
      'muting from an extra window clears that sender across channels, including kept references, in both windows',
      await waitFor(
        () =>
          both(`return !${row('namesake')} && !${row('other-channel')} &&
        !!${row('keep')} && !${muteButton(secondId)} && !c.mainWindow.kept.some(m => m.md5 === 'kick:mute-test-namesake')`),
        5000,
      ),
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
