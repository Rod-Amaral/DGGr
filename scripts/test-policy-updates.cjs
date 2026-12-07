'use strict';

// This fixture runs inside the guest renderer on both platforms. It uses no real account or policy uploads.
async function exercisePolicyUpdates(c, mode) {
  const kinds = ['terms', 'privacy'];
  const key = (kind) => 'dggr.policy.' + kind;
  const url = (kind) => 'https://api.github.com/repos/Rod-Amaral/DGGr/contents/' + kind.toUpperCase() + '.md?ref=main';
  const notice = () => document.querySelector('dialog[data-policy-notice][open]');
  const documentView = (kind) =>
    document.querySelector('[data-menu=about]:not([hidden]) [data-about-document=' + kind + ']:not([hidden])');
  const bridge = c.bridge;
  const app = await bridge.appInfo();
  const rateKey = 'dggr.fixture.policy-rate-limit';
  const originalPolicyGate = c.policies.github;
  const originalReleaseGate = c.updates.github;
  const savedRate = localStorage.getItem(rateKey);
  const originalStore = c.updates.fromStore;
  let releaseReply = null;
  const saved = kinds.map((kind) => localStorage.getItem(key(kind)));
  const hidden = Object.getOwnPropertyDescriptor(document, 'hidden');
  const about = c.menus.get('about');
  const requests = [];
  const results = [];
  const record = (name, value) => results.push([name, Boolean(value)]);
  const expire = () => {
    for (const kind of kinds) {
      const state = JSON.parse(localStorage.getItem(key(kind)) ?? '{}');
      localStorage.setItem(key(kind), JSON.stringify({ ...state, lastAttempt: 0 }));
    }
  };

  const publishedTerms = '# DGGr Terms of Service\n\n**Published: 2099-01-02**\n\nPublished fixture for guest testing.';
  const markedPrivacy =
    '# DGGr privacy policy\n\n_Last updated: 2 January 2099_\n\n<!-- dggr-published-policy -->\n\n' +
    '| Action | Destination | Data |\n| --- | --- | --- |\n| Check policy | Fixture provider | A public request |';
  // Harmless literal markup and a reserved invalid destination exercise the same renderer as a published file.
  const secondTerms =
    publishedTerms +
    '\n\nSecond edition. <em data-fixture-markup>Literal markup</em> ' +
    '![external illustration](https://example.invalid/fixture.png) [external site](https://example.invalid/)';
  const drafts = '# DGGr Terms of Service\n\n**Draft for review**\n\nNot yet published.';
  const replies = { terms: publishedTerms, privacy: markedPrivacy };
  let visible = mode !== 'full';
  let keepCache = false;
  const noticeAtStart = !!notice();

  try {
    localStorage.removeItem(rateKey);
    // Run the real cross-checker gate with isolated state, so the fixture never resets a live GitHub cooldown.
    c.updates.github = c.policies.github = new originalPolicyGate.constructor((req) => c.bridge.http(req), rateKey);
    if (mode !== 'verify-restart') c.policies.closeNotice();
    c.bridge = {
      ...bridge,
      appInfo: async () => ({ ...app, updatesFromStore: releaseReply === null, visible }),
      http: async (req) => {
        const kind = kinds.find((k) => req.url === url(k));
        if (!kind && !req.url.startsWith('https://api.github.com/repos/')) return bridge.http(req);
        requests.push({ ...req, kind });
        if (!kind && releaseReply && req.url.endsWith('/releases/latest')) return releaseReply;
        if (!kind) throw new Error('Unexpected GitHub repository request during policy check');
        const body = replies[kind];
        const status = typeof body === 'number' ? body : 200;
        return { status, ok: status === 200, body: typeof body === 'string' ? body : '', contentType: 'text/plain' };
      },
    };
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    if (mode === 'verify-restart') {
      await c.policies.check();
      return (
        !noticeAtStart &&
        !notice() &&
        requests.length === 0 &&
        c.policies.source('terms') === publishedTerms &&
        c.policies.source('privacy') === markedPrivacy
      );
    }
    for (const kind of kinds) localStorage.removeItem(key(kind));
    if (mode === 'prepare-restart') {
      await c.policies.check();
      const dismiss = notice()?.querySelector('[data-action=dismiss-policy]');
      dismiss?.click();
      keepCache =
        !!dismiss &&
        !notice() &&
        requests.length === 2 &&
        c.policies.source('terms') === publishedTerms &&
        c.policies.source('privacy') === markedPrivacy &&
        kinds.every((kind) => {
          const state = JSON.parse(localStorage.getItem(key(kind)));
          return state.lastAttempt > 0 && state.notified === state.source;
        });
      return keepCache;
    }

    await c.policies.check();
    record(
      'Store installations check both public policy URLs without credentials',
      requests.length === 2 &&
        kinds.every((kind) =>
          requests.some(
            (req) =>
              req.kind === kind &&
              (req.method ?? 'GET') === 'GET' &&
              !req.credentials &&
              !req.body &&
              req.headers?.Accept === 'application/vnd.github.raw+json',
          ),
        ),
    );
    record(
      'a hidden window keeps changed policies for the next visible check',
      !notice() && c.policies.source('terms') === publishedTerms && c.policies.source('privacy') === markedPrivacy,
    );
    visible = true;
    await c.policies.check();
    record(
      'two changed documents share one notice with both read actions',
      requests.length === 2 &&
        document.querySelectorAll('dialog[data-policy-notice][open]').length === 1 &&
        kinds.every((kind) => notice()?.querySelector('[data-action=read-' + kind + ']')) &&
        notice()?.querySelector('[data-action=dismiss-policy]'),
    );
    notice()?.querySelector('[data-action=read-privacy]')?.click();
    const privacy = documentView('privacy');
    record(
      'Read Privacy opens the cached publication offline with its data table',
      !notice() &&
        privacy?.querySelector('table tbody tr td')?.textContent === 'Check policy' &&
        privacy.textContent.includes('Fixture provider') &&
        requests.length === 2,
    );
    about.hide();

    await c.policies.check();
    record(
      'rereading persisted state within 24 hours makes no request or repeat notice',
      requests.length === 2 &&
        !notice() &&
        kinds.every((kind) => {
          const state = JSON.parse(localStorage.getItem(key(kind)));
          return state.lastAttempt > 0 && state.source === state.notified;
        }),
    );
    expire();
    replies.terms = drafts;
    await c.policies.check();
    record(
      'a draft on main leaves the last published Terms readable and does not alert',
      requests.length === 4 && !notice() && c.policies.source('terms') === publishedTerms,
    );

    expire();
    replies.terms = secondTerms;
    replies.privacy = 503;
    await c.policies.check();
    record(
      'a second edit on the same publication date is announced despite the other request failing',
      requests.length === 6 &&
        !!notice()?.querySelector('[data-action=read-terms]') &&
        !notice()?.querySelector('[data-action=read-privacy]') &&
        c.policies.source('privacy') === markedPrivacy,
    );
    notice()?.querySelector('[data-action=read-terms]')?.click();
    const terms = documentView('terms');
    record(
      'Read Terms displays the latest text without creating remote image, markup or link elements',
      !notice() &&
        terms?.textContent.includes('Second edition.') &&
        terms.textContent.includes('Literal markup') &&
        !terms.querySelector('[data-fixture-markup], img, script, iframe, a[href*="example.invalid"]'),
    );
    about.hide();

    expire();
    replies.terms = 403;
    replies.privacy = markedPrivacy;
    const beforeForbidden = requests.length;
    await c.policies.check();
    record(
      'an ordinary permission error still checks the other policy',
      requests.length === beforeForbidden + 2 && !localStorage.getItem(rateKey),
    );

    c.updates.fromStore = false;
    releaseReply = {
      ok: false,
      status: 403,
      body: '{"message":"You have exceeded a secondary rate limit."}',
      contentType: 'application/json',
      githubRateLimit: { retryAfter: '120' },
    };
    await c.updates.check();
    const beforeHold = requests.length;
    expire();
    await c.policies.check();
    await c.updates.check();
    record(
      'a release throttle stops both checkers while cached policies stay readable',
      requests.length === beforeHold &&
        JSON.parse(localStorage.getItem(rateKey)).until > Date.now() + 110_000 &&
        c.policies.source('privacy') === markedPrivacy,
    );

    localStorage.removeItem(rateKey); // Start a separate simulated rate-limit scenario.
    expire();
    replies.terms = 429;
    const beforeLimit = requests.length;
    await c.policies.check();
    await c.policies.check();
    await c.updates.check();
    record(
      'rate limiting leaves both documents available and reserves another attempt until tomorrow',
      requests.length === beforeLimit + 1 &&
        !notice() &&
        c.policies.source('terms') === secondTerms &&
        c.policies.source('privacy') === markedPrivacy,
    );
  } finally {
    c.policies.closeNotice();
    if (about.visible) about.hide();
    if (hidden) Object.defineProperty(document, 'hidden', hidden);
    else delete document.hidden;
    c.bridge = bridge;
    c.updates.fromStore = originalStore;
    c.updates.github = originalReleaseGate;
    c.policies.github = originalPolicyGate;
    if (savedRate === null) localStorage.removeItem(rateKey);
    else localStorage.setItem(rateKey, savedRate);
    if (!keepCache)
      kinds.forEach((kind, i) => {
        if (saved[i] === null) localStorage.removeItem(key(kind));
        else localStorage.setItem(key(kind), saved[i]);
      });
  }
  return results;
}

async function runFixture(R, mode) {
  // A startup request might already be in progress. The restart verification itself must not initiate a network read.
  if (mode !== 'verify-restart') await R('await c.policies.check(); return true;');
  return R(`return (${exercisePolicyUpdates.toString()})(c, ${JSON.stringify(mode)});`);
}

module.exports = async function testPolicyUpdates(R, check) {
  const results = await runFixture(R, 'full');
  for (const [name, ok] of results) check(name, ok);
};

module.exports.preparePolicyRestart = (R) => runFixture(R, 'prepare-restart');
module.exports.verifyPolicyRestart = (R) => runFixture(R, 'verify-restart');
