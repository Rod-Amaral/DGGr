'use strict';

// Exercise the real chat link handlers on both platforms. All browser, embed and API calls are captured locally.
module.exports = async function checkXPostConsent({ R, check }) {
  const result = await R(`
    const bridge = c.bridge;
    const getJson = c.api.getJson;
    const embeds = [], opened = [], requests = [];
    let available = true;
    c.bridge = { ...bridge, openXPost: async id => { embeds.push(id); return available; }, openExternal: url => opened.push(url) };
    c.api.getJson = async url => { requests.push(url); throw new Error('Unexpected guest preview request'); };
    const dialog = () => document.querySelector('dialog.x-post-consent[open]');
    const button = name => dialog()?.querySelector('[name="' + name + '"]');
    const activate = link => {
      // Prevent a real browser navigation even if the feature fails to intercept the test link.
      let intercepted = false;
      window.addEventListener('click', event => { intercepted = event.defaultPrevented; event.preventDefault(); }, { once: true });
      link.click();
      return intercepted;
    };
    const row = (nick, text) => {
      c.source.dispatchRaw('MSG ' + JSON.stringify({ nick, roles: ['USER'], features: [], timestamp: Date.now(), data: text }));
      return c.layout.outputFrame.querySelector('[data-username="' + nick.toLowerCase() + '"] a.externallink');
    };
    try {
      const link = row('XConsentTester', 'https://twitter.com/example/status/120?ref_src=fixture');
      const flagged = row('XFlaggedTester', 'nsfw https://x.com/example/status/121');
      const other = row('XOtherTester', 'https://x.com/i/web/status/122');
      const hover = a => a.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      hover(link); hover(flagged); hover(other);
      await Promise.resolve();
      const quiet = !dialog() && document.querySelector('.link-preview-tip').hidden && !requests.length && !embeds.length && !opened.length;
      const flaggedDirect = flagged.matches('.nsfw-link') && !activate(flagged) && !dialog();
      const intercepted = activate(link);
      const notice = dialog();
      const accessible = intercepted && notice?.matches(':modal') && document.activeElement === button('cancel-x-post') &&
        notice.querySelector('#' + notice.getAttribute('aria-labelledby'))?.textContent.includes('X post') &&
        /IP address/.test(notice.textContent) && /cookies/.test(notice.textContent) && /interest-based advertising/.test(notice.textContent);
      button('cancel-x-post').click();
      const cancel = !dialog() && !requests.length && !embeds.length && !opened.length;
      activate(link);
      button('x-privacy').click();
      const help = opened.length === 1 && opened[0] === 'https://help.x.com/en/personalization-data-settings' && !!dialog() && !embeds.length;
      button('open-x-post').click();
      const browser = !dialog() && opened.length === 2 && opened[1] === 'https://x.com/i/status/120' && !embeds.length;
      activate(link);
      button('load-x-post').click();
      await new Promise(resolve => setTimeout(resolve, 0));
      const loaded = !dialog() && embeds.join() === '120';
      activate(other);
      const perPost = !!dialog() && embeds.join() === '120';
      available = false;
      button('load-x-post').click();
      await new Promise(resolve => setTimeout(resolve, 0));
      const retry = !!dialog()?.querySelector('[role=status]')?.textContent && !button('load-x-post').disabled && embeds.join() === '120,122';
      const android = document.documentElement.classList.contains('platform-android');
      if (android) window.__dggBack(); else button('cancel-x-post').click();
      return { quiet, flaggedDirect, accessible: !!accessible, cancel, help, browser, loaded, perPost, retry, dismissed: !dialog(), noApiRequests: !requests.length };
    } finally {
      dialog()?.close();
      c.api.getJson = getJson;
      c.bridge = bridge;
    }
  `);
  check(
    'X post links and hover make no request; flagged posts keep their ordinary link behavior',
    result.quiet && result.flaggedDirect && result.noApiRequests,
    result,
  );
  check(
    'X consent explains privacy and opt-out, focuses Cancel, and opens X or its instructions only by choice',
    result.accessible && result.cancel && result.help && result.browser,
    result,
  );
  check(
    'loading an X post passes only its ID, asks again for the next post and offers recovery if unavailable',
    result.loaded && result.perPost && result.retry && result.dismissed,
    result,
  );
};
