// This document is loaded only in a dedicated view after consent. It receives just a public post ID.
(() => {
  const id = location.hash.slice(1);
  const post = document.getElementById('post');
  const status = document.getElementById('status');
  const open = document.getElementById('open');
  if (!/^[0-9]{1,20}$/.test(id)) {
    status.textContent = 'Invalid X post link.';
    return;
  }
  open.href = 'https://x.com/i/status/' + id;
  open.hidden = false;
  function unavailable() {
    status.textContent = 'This post couldn’t be displayed.';
  }

  const timer = setTimeout(unavailable, 15000);
  const script = document.createElement('script');
  script.src = 'https://platform.twitter.com/widgets.js';
  script.referrerPolicy = 'no-referrer';
  script.onerror = () => {
    clearTimeout(timer);
    unavailable();
  };
  script.onload = () => {
    if (!window.twttr?.ready) {
      clearTimeout(timer);
      unavailable();
      return;
    }
    window.twttr.ready(async (api) => {
      try {
        const widget = await api.widgets.createTweet(id, post, {
          theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
          dnt: true,
        });
        if (widget) status.hidden = true;
        else unavailable();
      } catch {
        unavailable();
      } finally {
        clearTimeout(timer);
      }
    });
  };
  document.head.append(script);
})();
