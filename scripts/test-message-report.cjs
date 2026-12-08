/** Runs inside the real renderer with synthetic chat frames and local profile, clipboard and email fixtures. */
async function inspectReport(c, useDesktopMail) {
  const bridge = c.bridge;
  const copied = [];
  const emails = [];
  c.bridge = {
    ...bridge,
    copyText: async (body) => {
      copied.push(body);
      return true;
    },
    composeDestinyReport: useDesktopMail
      ? (body) => bridge.composeDestinyReport(body)
      : async (body) => {
          emails.push(body);
          return false;
        },
  };
  const time = 1796605200000;
  const nick = 'ReportFixture';
  const message = 'selected <b> &bcc=elsewhere@example.org @MentionFixture';
  const user = { id: 92016, nick, roles: [], features: [], timestamp: time };
  const privateText = 'private report fixture';
  const removedSenderText = 'removed sender card fixture';
  const unconfirmedText = 'report fixture with no server time';
  const statusText = 'local report status fixture';
  const dispatch = (event, data) => c.source.dispatchRaw(event + ' ' + JSON.stringify(data));
  const find = (text) => c.mainWindow.messages.find((line) => line.message === text)?.el;
  const context = (target) =>
    target.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 45, clientY: 45 }),
    );
  const key = (target, key, shiftKey = false) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, shiftKey }));
  const actions = c.menus.get('message-actions');
  const panel = c.menus.get('message-report');
  const profile = c.menus.get('user-info');
  const visibleButtons = (menu) => [...menu.body.querySelectorAll('button')].filter((el) => el.getClientRects().length);
  const button = (menu, label) => visibleButtons(menu).find((el) => el.textContent.trim() === label);
  const report = 'Report to destiny.gg…';
  const showWhispers = c.bool('showhispersinchat');
  const reply = c.replyUsername;
  const userInfo = c.api.userInfo;
  const rustleLogs = c.api.rustleLogs;
  c.api.userInfo = async (nick) => ({ nick, features: [], roles: [] });
  c.api.rustleLogs = async () => [];
  try {
    c.set('showhispersinchat', true, false);
    dispatch('MSG', { ...user, data: message });
    dispatch('PRIVMSG', { ...user, data: privateText, messageid: 'report-fixture' });
    dispatch('MSG', { ...user, timestamp: null, data: unconfirmedText });
    c.status(statusText);
    const row = find(message);
    const text = row.querySelector('.text');
    const inline = !!row.querySelector('button:not([hidden]), .kick-report-link, [data-kick-mute]');
    context(text);
    const guestMenu = actions.visible && visibleButtons(actions).map((el) => el.textContent.trim());
    actions.hide();
    const keyboard = ['ContextMenu', 'F10'].every((name) => {
      row.focus();
      const reachable = row.tabIndex === 0 && document.activeElement === row;
      key(row, name, name === 'F10');
      const opened = actions.visible && button(actions, report) === document.activeElement;
      key(document.activeElement, 'Escape');
      return reachable && opened && !actions.visible && document.activeElement === row;
    });

    context(row.querySelector('.user'));
    await Promise.resolve();
    const senderAction = button(profile, report);
    const senderMenu = profile.visible && !actions.visible && !!senderAction;
    senderAction?.click();
    const senderDraft = panel.visible && panel.body.querySelector('pre').textContent.includes(message);
    panel.hide();
    profile.hide();

    context(text.querySelector('.chat-user'));
    await Promise.resolve();
    const mentionProfile = profile.visible && !actions.visible && !button(profile, report);
    profile.hide();
    const link = text.querySelector('a[href]');
    const nativeLink = !!link && context(link) && !actions.visible && !profile.visible;
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(text);
    selection.removeAllRanges();
    selection.addRange(range);
    const nativeSelection = !selection.isCollapsed && context(text) && !actions.visible;
    selection.removeAllRanges();

    const hasModPowers = c.hasModPowers;
    let spotlight;
    try {
      c.hasModPowers = () => true;
      context(text);
      spotlight = actions.visible && !!button(actions, 'Spotlight message');
    } finally {
      actions.hide();
      c.hasModPowers = hasModPowers;
    }
    context(text);
    button(actions, report).click();
    const reason = panel.body.querySelector('textarea');
    reason.value = 'fixture reason';
    reason.dispatchEvent(new Event('input'));
    const preview = panel.body.querySelector('pre');
    const draft = preview.textContent;
    const plain = preview.childElementCount === 0;
    button(panel, 'Copy report').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const email = button(panel, 'Open email draft');
    email.click();
    for (let n = 0; n < 100 && email.disabled; n++) await new Promise((resolve) => setTimeout(resolve, 20));
    const feedback = panel.body.querySelector('[role=status]').textContent;
    button(panel, 'Cancel').click();
    const focusRecovered = document.activeElement === row;
    context(text);
    button(actions, report).click();
    const clean = panel.body.querySelector('textarea').value === '';
    panel.hide();
    const excluded = [privateText, unconfirmedText, statusText].every((label) => {
      const row = find(label);
      if (!row) return false;
      context(row.querySelector('.text'));
      const hidden = !actions.visible && !panel.visible;
      actions.hide();
      return hidden;
    });
    context(text);
    const wasOpen = actions.visible;
    c.mainWindow.removeMessage(c.mainWindow.messages.find((line) => line.el === row));
    const removed = wasOpen && !actions.visible;
    dispatch('MSG', { ...user, data: removedSenderText });
    const removedSender = c.mainWindow.messages.find((line) => line.message === removedSenderText);
    context(removedSender.el.querySelector('.user'));
    const staleReport = button(profile, report);
    c.mainWindow.removeMessage(removedSender);
    const cardLostReport = !!staleReport && profile.visible && !button(profile, report);
    staleReport?.click();
    const cardSurvivesRemoval = cardLostReport && profile.visible && !panel.visible;
    return {
      cardSurvivesRemoval,
      nativeSelection,
      spotlight,
      removed,
      guestMenu,
      inline,
      keyboard,
      senderMenu,
      senderDraft,
      mentionProfile,
      nativeLink,
      excluded,
      focusRecovered,
      plain,
      complete:
        draft.includes(message) &&
        draft.includes(nick) &&
        draft.includes(new Date(time).toISOString()) &&
        draft.includes('fixture reason') &&
        !draft.includes(privateText),
      copied: copied.length === 1 && copied[0] === draft,
      clean,
      handedOff: useDesktopMail
        ? feedback.includes('Review and send')
        : emails.length === 1 && emails[0] === draft && feedback.includes('Copy the report'),
    };
  } finally {
    for (const menu of [panel, actions, profile]) menu.hide();
    for (const line of [...c.mainWindow.messages]) {
      if ([message, privateText, removedSenderText, unconfirmedText, statusText].includes(line.message))
        c.mainWindow.removeMessage(line);
    }
    const fixture = c.whispers.get(nick.toLowerCase());
    if (fixture?.unread) c.menus.get('whispers').decrementUnread(fixture.unread);
    c.whispers.delete(nick.toLowerCase());
    c.replyUsername = reply;
    c.set('showhispersinchat', showWhispers, false);
    c.api.userInfo = userInfo;
    c.api.rustleLogs = rustleLogs;
    c.bridge = bridge;
  }
}

module.exports = async function testMessageReport(R, check, capturedMail) {
  const inspected = await R(`return (${inspectReport})(c, ${!!capturedMail});`);
  check(
    'right-clicking a public message shows only its report action for a guest and leaves the line free of buttons',
    !inspected.inline && inspected.guestMenu?.join() === 'Report to destiny.gg…',
    inspected,
  );
  check('ContextMenu and Shift+F10 open the focused row’s actions, and Escape restores focus', inspected.keyboard);
  check(
    'right-clicking the sender opens their profile with a report for this message',
    inspected.senderMenu && inspected.senderDraft,
  );
  check(
    'a mention opens its own profile without a report, and a link keeps its native context menu',
    inspected.mentionProfile && inspected.nativeLink,
  );
  check('selected text keeps its native context menu', inspected.nativeSelection);
  check('moderators can still reach Spotlight on a public message', inspected.spotlight);
  check('removing the selected message dismisses its actions', inspected.removed);
  check(
    'removing the source row keeps its sender card open and removes access to the report draft',
    inspected.cardSurvivesRemoval,
  );
  check('whispers, messages without a server timestamp and system notices have no report action', inspected.excluded);
  check(
    'public report includes only the selected plain-text message, sender, UTC time and reason',
    inspected.complete && inspected.plain,
  );
  check(
    'copy, email handoff and cancel work without a chat login and cancel returns focus to the row',
    inspected.copied && inspected.handedOff && inspected.clean && inspected.focusRecovered,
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
