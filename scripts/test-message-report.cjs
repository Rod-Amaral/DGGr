/** Inject synthetic public and private frames; never send a report or touch the OS clipboard. */
module.exports = async function testMessageReport(R, check, capturedMail) {
  const inspected = await R(`
    const originalBridge = c.bridge;
    const fakeMail = [];
    const copied = [];
    c.bridge = { ...originalBridge,
      copyText: async body => { copied.push(body); return true; },
      composeDestinyReport: ${capturedMail ? 'body => originalBridge.composeDestinyReport(body)' : 'async body => { fakeMail.push(body); return false; }'},
    };
    const time = 1796605200000;
    const nick = 'ReportFixture';
    const message = 'selected <b> &bcc=elsewhere@example.org';
    const user = { id: 92016, nick, roles: [], features: [], timestamp: time };
    const showWhispers = c.bool('showhispersinchat');
    const reply = c.replyUsername;
    try {
      c.set('showhispersinchat', true, false);
      c.source.dispatchRaw('MSG ' + JSON.stringify({ ...user, data: message }));
      c.source.dispatchRaw('PRIVMSG ' + JSON.stringify({ ...user, data: 'private report fixture', messageid: 'report-fixture' }));
      const row = c.mainWindow.messages.find(m => m.publicChatLine && m.message === message).el;
      const trigger = row.querySelector('.message-actions-trigger');
      const actions = c.menus.get('message-actions');
      const panel = c.menus.get('message-report');
      const open = () => {
        trigger.click();
        const option = [...actions.body.querySelectorAll('button')].find(el => el.textContent.includes('Report'));
        option.click();
      };
      trigger.focus();
      const accessible = getComputedStyle(trigger).display !== 'none' && Number(getComputedStyle(trigger).opacity) > 0;
      trigger.click();
      const guestMenu = actions.visible && [...actions.body.querySelectorAll('button')].filter(el => !el.hidden).map(el => el.textContent);
      actions.hide();
      open();
      const reason = panel.body.querySelector('textarea');
      reason.value = 'fixture reason';
      reason.dispatchEvent(new Event('input'));
      const preview = panel.body.querySelector('pre');
      const draft = preview.textContent;
      const plain = preview.childElementCount === 0;
      const action = text => [...panel.body.querySelectorAll('button')].find(el => el.textContent === text).click();
      action('Copy report');
      await new Promise(resolve => setTimeout(resolve, 0));
      action('Open email draft');
      for (let n = 0; n < 100 && panel.body.querySelector('button').disabled; n++)
        await new Promise(resolve => setTimeout(resolve, 20));
      const feedback = panel.body.querySelector('[role=status]').textContent;
      action('Cancel');
      open();
      const clean = panel.body.querySelector('textarea').value === '';
      panel.hide();
      const whisper = c.mainWindow.messages.find(m => m.message === 'private report fixture');
      if (whisper) actions.openFor(whisper.el, whisper.el);
      const noPrivateAction = !!whisper && !actions.visible && !whisper.publicChatLine;
      return { guestMenu, accessible, plain, complete: draft.includes(message) && draft.includes(nick) &&
        draft.includes(new Date(time).toISOString()) && draft.includes('fixture reason') && !draft.includes('private report fixture'),
        copied: copied.length === 1 && copied[0] === draft, clean, noPrivateAction,
        handedOff: ${capturedMail ? "feedback.includes('Review and send')" : "fakeMail.length === 1 && fakeMail[0] === draft && feedback.includes('Copy the report')"} };
    } finally {
      const fixture = c.whispers.get(nick.toLowerCase());
      if (fixture?.unread) c.menus.get('whispers').decrementUnread(fixture.unread);
      c.whispers.delete(nick.toLowerCase());
      c.replyUsername = reply;
      c.set('showhispersinchat', showWhispers, false);
      c.bridge = originalBridge;
    }
  `);
  check(
    'guests can reach public report actions and moderator actions stay hidden',
    inspected.accessible && inspected.guestMenu?.join() === 'Report to destiny.gg…',
    inspected,
  );
  check(
    'public report includes only the selected plain-text message, sender, UTC time and reason',
    inspected.complete && inspected.plain && inspected.noPrivateAction,
    inspected,
  );
  check(
    'copy, email handoff and discarded draft work without a chat login',
    inspected.copied && inspected.handedOff && inspected.clean,
    inspected,
  );
  if (capturedMail) {
    const url = capturedMail.findLast((value) => value.startsWith('mailto:'));
    const draft = url && new URL(url);
    check(
      'desktop hands only a fixed-recipient draft to the email app',
      draft?.pathname === 'contact@destiny.gg' &&
        !draft.searchParams.has('bcc') &&
        draft.searchParams.get('body').includes('fixture reason'),
    );
  }
};
