'use strict';

// All provider replies are served by the private guest fixture. Only the OAuth callback uses a socket, on loopback.
module.exports = async function testKickAuthorization({ R, opened, check, waitFor, apiFixtures }) {
  const saved = await R('return (await c.bridge.prefs.get()).externalChats');
  const setChats = (value) => R(`c.bridge.prefs.setExternalChats(${JSON.stringify(value)})`);
  let refreshReply;
  let finishRefresh;
  let refreshes = 0;
  let account = '';
  apiFixtures.kickAuth = (grant) => {
    if (grant === 'account') return Response.json({ data: [{ name: account }] });
    if (grant === 'authorization_code')
      return Response.json({ access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 1 });
    refreshes++;
    return refreshReply();
  };
  const signIn = async (name) => {
    account = name;
    const start = opened.length;
    const pending = R("return await c.bridge.externalChats.signIn('kick')");
    try {
      const getUrl = () => opened.slice(start).find((url) => url.startsWith('https://id.kick.com/oauth/authorize?'));
      if (!(await waitFor(getUrl, 5000))) throw new Error('Kick fixture did not receive a browser sign-in');
      const callback = new URL('http://127.0.0.1:47821/callback');
      callback.searchParams.set('state', new URL(getUrl()).searchParams.get('state'));
      callback.searchParams.set('code', 'guest-fixture-code');
      const res = await fetch(callback);
      if (!res.ok || !(await pending).ok) throw new Error('Kick fixture sign-in did not finish');
    } finally {
      await R('return await c.bridge.externalChats.cancelSignIn()');
      await pending;
    }
  };
  const seed = async () => {
    await R("return await c.bridge.externalChats.setKickMute(782235, 'FixtureMute')");
    return R(`return c.addExternalMessage({ source: 'kick', channel: 'fixture', id: 'auth-loss-fixture',
      user: { name: 'FixtureAuthor' }, text: 'Local row', timestamp: Date.now() })`);
  };
  const state = () =>
    R(`const prefs = await c.bridge.prefs.get();
    return { account: prefs.externalAccounts.kick ?? null, keys: prefs.externalKeysSaved.includes('kickClientId') &&
      prefs.externalKeysSaved.includes('kickClientSecret'), row: c.mainWindow.messages.some(m => m.md5 === 'kick:auth-loss-fixture'),
      muted: prefs.kickMutes.some(m => m.id === 782235), enabled: prefs.externalChats.kick.show && prefs.externalChats.kick.send };`);
  const intact = (st) => st.account === account && st.keys && st.row && st.muted && st.enabled;
  const trySend = () => R("return await c.bridge.externalChats.send('kick', 'Local fixture')");
  try {
    await setChats({
      ...saved,
      powerUser: true,
      kick: { ...saved.kick, show: true, send: true, mode: 'channel', channel: '', startNgrok: false },
    });
    await waitFor(() => R("return c.externalChats.kick.send && c.externalChats.kick.channel === ''"), 3000);
    for (const loss of ['invalid grant', 'reduced scopes']) {
      await signIn('FixtureAccount');
      const seeded = await seed();
      const before = refreshes;
      refreshReply = () => Response.json({ error: 'invalid_grant' }, { status: 503 });
      const transient = await trySend();
      check(
        'Kick temporary refresh failure retains the account, messages and mutes before ' + loss,
        seeded &&
          !transient.ok &&
          /try again/i.test(transient.error) &&
          refreshes === before + 1 &&
          intact(await state()),
      );
      refreshReply =
        loss === 'invalid grant'
          ? () => Response.json({ error: 'invalid_grant' }, { status: 400 })
          : () => Response.json({ access_token: 'reduced', scope: 'user:read' });
      const result = await trySend();
      check(
        'Kick ' + loss + ' clears the account, displayed messages and mutes while retaining keys and preferences',
        !result.ok &&
          refreshes === before + 2 &&
          (await waitFor(async () => {
            const st = await state();
            return st.account === null && st.keys && !st.row && !st.muted && st.enabled;
          }, 3000)),
      );
    }
    await signIn('PreviousFixture');
    const seeded = await seed();
    refreshReply = () =>
      new Promise((resolve) => {
        finishRefresh = resolve;
      });
    const inFlight = trySend();
    if (!(await waitFor(() => !!finishRefresh, 5000))) throw new Error('Kick fixture refresh did not start');
    await signIn('ReplacementFixture');
    finishRefresh(Response.json({ error: 'invalid_grant' }, { status: 400 }));
    await inFlight;
    check(
      'a delayed Kick revocation from the previous sign-in preserves the replacement account, mutes and messages',
      seeded && intact(await state()),
    );
  } finally {
    finishRefresh?.(Response.json({}, { status: 503 }));
    apiFixtures.kickAuth = null;
    await R("return await c.bridge.externalChats.signOut('kick')");
    await setChats(saved);
  }
};
