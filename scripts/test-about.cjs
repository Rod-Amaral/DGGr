// Run the same offline document checks in the desktop renderer and Android WebView.
module.exports = async function testAbout(R, check, waitFor, pressBack) {
  const panel = '[data-menu="about"]:not([hidden])';
  const visible = '!!document.querySelector(' + JSON.stringify(panel) + ')';
  const overview = '!!document.querySelector(' + JSON.stringify(panel + ' .about-overview:not([hidden])') + ')';

  await R(`
    // Settings normally also checks for an update. About must work without that lookup.
    const checkUpdates = c.updates.check;
    c.updates.check = async () => {};
    try {
      document.querySelector('[data-tool=settings]').click();
      document.querySelector('[data-menu=settings]:not([hidden]) [data-action=open-about]').click();
    } finally {
      c.updates.check = checkUpdates;
    }
  `);
  check(
    'Settings opens About with the installed version, independently of release checks',
    await waitFor(
      () =>
        R(`
      const version = (await window.dggDesktop.appInfo()).version;
      const label = document.querySelector('${panel} [data-installed-version]');
      return Boolean(version) && label?.textContent === 'Version ' + version;
    `),
      3000,
    ),
  );

  for (const id of ['terms', 'privacy']) {
    const doc = panel + ' [data-about-document=' + id + ']:not([hidden])';
    const result = await R(`
      // Exercise the installed copy even if a newer publication has already been cached.
      const source = c.policies.source;
      try {
        c.policies.source = () => null;
        document.querySelector('${panel} [data-action=show-${id}]')?.click();
      } finally {
        c.policies.source = source;
      }
      const article = document.querySelector('${doc}');
      const template = document.getElementById('dggr-${id}');
      if (!article || !template) return false;
      const text = article.textContent;
      const heading = article.querySelector('h1')?.textContent;
      const plain = (value) => value.replace(/\\s+/g, '');
      if (plain(text) !== plain(template.content.textContent) || !text.includes('rodrigoamaral@rodrod.pt')) return false;
      if ('${id}' === 'terms') return heading === 'DGGr Terms of Service';
      return !article.querySelector('a[href]') && heading?.toLowerCase() === 'dggr privacy policy' &&
        article.querySelectorAll('table thead th').length === 3 &&
        article.querySelectorAll('table tbody tr').length > 1 &&
        text.includes('What DGGr sends') && text.includes('Your rights (GDPR)');
    `);
    check(
      id === 'terms'
        ? 'About shows the complete bundled Terms of Service'
        : 'About shows the full privacy policy with its data table and contact',
      result,
    );
    if (id === 'terms') {
      const linkOpened = await R(`
        const links = document.querySelectorAll('${doc} a[href]');
        const expected = 'https://www.youtube.com/t/terms';
        if (links.length !== 1 || links[0].getAttribute('href') !== expected || links[0].textContent !== 'YouTube Terms of Service') return false;
        const bridge = c.bridge;
        const opened = [];
        c.bridge = { ...bridge, openExternal: (url) => opened.push(url) };
        let handled = false;
        // Observe the app's handling, and also prevent real navigation if that handling regresses.
        const preventNavigation = (e) => { handled = e.defaultPrevented; e.preventDefault(); };
        document.addEventListener('click', preventNavigation);
        try {
          links[0].click();
          return handled && opened.length === 1 && opened[0] === expected;
        } finally {
          document.removeEventListener('click', preventNavigation);
          c.bridge = bridge;
        }
      `);
      check('The YouTube Terms link opens the approved address in the system browser', linkOpened);
      check(
        'Back from a document returns to the About overview',
        await pressBack('!!document.querySelector(' + JSON.stringify(doc) + ')', overview),
      );
    } else {
      await R(`document.querySelector('${panel} [data-action=back-to-about]')?.click();`);
      check('Back to About returns to the document choices', await R('return ' + overview));
    }
  }
  check('Back from About closes the menu and leaves chat open', await pressBack(overview, '!(' + visible + ')'));
  await require('./test-policy-updates.cjs')(R, check);
};
