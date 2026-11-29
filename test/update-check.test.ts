// The update checker's whole flow with a fake bridge: asking GitHub, deciding,
// remembering the pop-up before it shows, banner listeners, failures, and
// opening the link. Only drawing the pop-up is replaced (the self-tests check
// the real one in the app).

import { describe, expect, it, vi } from 'vitest';
import type { Chat } from '../src/renderer/chat';
import { LATEST_RELEASE_API, type LatestRelease } from '../src/renderer/core/releases';
import type { AppPrefs, HttpRequest, HttpResponse } from '../src/shared/ipc';
import { UpdateChecker } from '../src/renderer/ui/update-check';

interface Fake {
  requests: HttpRequest[];
  opened: string[];
  notified: string[];
  shown: string[];
  prefs: Partial<AppPrefs>;
  response: () => Promise<HttpResponse>;
  version: string;
  visible: boolean;
}

function setup(over: Partial<Fake> = {}) {
  const fake: Fake = {
    requests: [],
    opened: [],
    notified: [],
    shown: [],
    prefs: { releaseNotified: '' },
    response: async () => ok({ tag_name: 'v9.0.0', body: '### Summary\n- Big new thing\n- Bug fixes' }),
    version: '3.1.2',
    visible: true,
    ...over,
  };
  const bridge = {
    http: (req: HttpRequest) => {
      fake.requests.push(req);
      return fake.response();
    },
    appInfo: async () => ({ version: fake.version, platform: 'test', electron: '', chrome: '', visible: fake.visible }),
    prefs: {
      get: async () => fake.prefs as AppPrefs,
      setReleaseNotified: (tag: string) => {
        fake.notified.push(tag);
        fake.prefs.releaseNotified = tag; // what the real bridge does
      },
    },
    openExternal: (url: string) => fake.opened.push(url),
  };
  const chat = { bridge } as unknown as Chat;
  const checker = new UpdateChecker(chat);
  // Drawing the pop-up needs a DOM: record it instead, and check it was remembered first.
  (checker as unknown as { showDialog: (r: LatestRelease) => void }).showDialog = (r) => {
    expect(fake.notified).toContain(r.tag);
    fake.shown.push(r.tag);
  };
  return { fake, checker };
}

const ok = (json: unknown): HttpResponse => ({
  ok: true,
  status: 200,
  body: JSON.stringify(json),
  contentType: 'application/json',
});

describe('UpdateChecker', () => {
  it('asks GitHub’s latest release, without cookies', async () => {
    const { fake, checker } = setup();
    await checker.check();
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]!.url).toBe(LATEST_RELEASE_API);
    expect(fake.requests[0]!.credentials).toBeFalsy();
    expect(fake.requests[0]!.method ?? 'GET').toBe('GET');
  });

  it('a newer release: remembers it, shows the pop-up once, and keeps the banner', async () => {
    const { fake, checker } = setup();
    const changes = vi.fn();
    checker.onChange(changes);
    await checker.check();
    expect(fake.notified).toEqual(['v9.0.0']);
    expect(fake.shown).toEqual(['v9.0.0']);
    expect(checker.latest?.summary).toEqual(['Big new thing', 'Bug fixes']);
    expect(checker.currentVersion).toBe('3.1.2');
    expect(changes).toHaveBeenCalledTimes(1);
    // Later checks: banner stays, no second pop-up.
    await checker.check();
    await checker.check();
    expect(fake.shown).toEqual(['v9.0.0']);
    expect(fake.notified).toEqual(['v9.0.0']);
    expect(checker.latest?.tag).toBe('v9.0.0');
  });

  it('already told about it (e.g. before a restart): banner, no pop-up', async () => {
    const { fake, checker } = setup({ prefs: { releaseNotified: 'v9.0.0' } });
    await checker.check();
    expect(fake.shown).toEqual([]);
    expect(fake.notified).toEqual([]);
    expect(checker.latest?.tag).toBe('v9.0.0');
  });

  it('shares a lookup across simultaneous triggers and uses the window visibility when it finishes', async () => {
    let finish!: (response: HttpResponse) => void;
    const { fake, checker } = setup({ response: () => new Promise((resolve) => (finish = resolve)) });
    const checks = [checker.check(), checker.check(), checker.check()];
    expect(fake.requests).toHaveLength(1);
    fake.visible = false;
    finish(ok({ tag_name: 'v9.0.0' }));
    await Promise.all(checks);
    expect(checker.latest?.tag).toBe('v9.0.0');
    expect(fake.notified).toEqual([]);
    expect(fake.shown).toEqual([]);

    const background = checker.check();
    fake.visible = true;
    const foreground = checker.check();
    const settings = checker.check();
    // The cached notice is shown while the shared network lookup is still in progress.
    await vi.waitFor(() => expect(fake.shown).toEqual(['v9.0.0']));
    expect(fake.requests).toHaveLength(2);
    finish({ ok: false, status: 503, body: '', contentType: '' });
    await Promise.all([background, foreground, settings]);
    expect(fake.notified).toEqual(['v9.0.0']);
    expect(checker.latest?.tag).toBe('v9.0.0');
  });

  it('queues only the latest release while hidden and remembers it across later checks and restarts', async () => {
    let tag = 'v8.0.0';
    const { fake, checker } = setup({ visible: false, response: async () => ok({ tag_name: tag }) });
    await checker.check();
    tag = 'v9.0.0';
    await checker.check();
    expect(fake.shown).toEqual([]);
    expect(fake.prefs.releaseNotified).toBe('');
    fake.visible = true;
    await checker.check();
    expect(fake.shown).toEqual(['v9.0.0']);

    const restarted = setup({ prefs: { ...fake.prefs }, response: fake.response });
    await restarted.checker.check();
    expect(restarted.fake.shown).toEqual([]);
    expect(restarted.checker.latest?.tag).toBe('v9.0.0');
    // A stale preference snapshot or an older latest release must never repeat a notice.
    fake.prefs.releaseNotified = '';
    tag = 'v8.0.0';
    await checker.check();
    tag = 'v9.0.0';
    await checker.check();
    expect(fake.shown).toEqual(['v9.0.0']);
    tag = 'v10.0.0';
    await checker.check();
    expect(fake.shown).toEqual(['v9.0.0', 'v10.0.0']);
  });

  it('an even newer release later: tells again', async () => {
    let tag = 'v9.0.0';
    const { fake, checker } = setup({ response: async () => ok({ tag_name: tag, body: '' }) });
    await checker.check();
    tag = 'v9.1.0';
    await checker.check();
    expect(fake.shown).toEqual(['v9.0.0', 'v9.1.0']);
  });

  it('up to date, or a build newer than GitHub’s: nothing', async () => {
    for (const tag of ['v3.1.2', 'v3.0.0']) {
      const { fake, checker } = setup({ response: async () => ok({ tag_name: tag }) });
      await checker.check();
      expect(fake.shown, tag).toEqual([]);
      expect(checker.latest, tag).toBeNull();
    }
  });

  it('after updating the app, the banner goes away', async () => {
    const { fake, checker } = setup();
    await checker.check();
    expect(checker.latest).not.toBeNull();
    fake.version = '9.0.0';
    await checker.check();
    expect(checker.latest).toBeNull();
  });

  it.each([
    ['an HTTP error', async () => ({ ok: false, status: 500, body: '', contentType: '' })],
    [
      'rate limited',
      async () => ({ ok: false, status: 403, body: '{"message":"API rate limit exceeded"}', contentType: '' }),
    ],
    ['not JSON', async () => ({ ok: true, status: 200, body: '<html>', contentType: 'text/html' })],
    ['a JSON error object', async () => ok({ message: 'Not Found' })],
    ['a draft', async () => ok({ tag_name: 'v9.0.0', draft: true })],
    ['no connection', async () => Promise.reject(new Error('offline'))],
  ])('%s: quietly nothing, and it tries again next time', async (_label, response) => {
    const { fake, checker } = setup({ response: response as Fake['response'] });
    await expect(checker.check()).resolves.toBeUndefined();
    expect(fake.shown).toEqual([]);
    expect(fake.notified).toEqual([]);
    expect(checker.latest).toBeNull();
  });

  it('a failed check keeps what an earlier one found', async () => {
    let fail = false;
    const { checker } = setup({
      response: async () => (fail ? Promise.reject(new Error('offline')) : ok({ tag_name: 'v9.0.0' })),
    });
    await checker.check();
    fail = true;
    await checker.check();
    expect(checker.latest?.tag).toBe('v9.0.0');
  });

  it('“See what’s new” opens the release page on GitHub', async () => {
    const { fake, checker } = setup();
    await checker.check();
    checker.open(checker.latest!);
    expect(fake.opened).toEqual(['https://github.com/Rod-Amaral/DGGr/releases/tag/v9.0.0']);
  });

  it('listeners can unsubscribe', async () => {
    const { checker } = setup();
    const changes = vi.fn();
    const off = checker.onChange(changes);
    off();
    await checker.check();
    expect(changes).not.toHaveBeenCalled();
  });

  it('checks soon after start and then every 6 hours', async () => {
    vi.useFakeTimers();
    try {
      const { fake, checker } = setup();
      checker.start();
      expect(fake.requests).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fake.requests).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
      expect(fake.requests).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
      expect(fake.requests).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
