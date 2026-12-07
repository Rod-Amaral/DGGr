// The update checker's whole flow with a fake bridge: asking GitHub, deciding,
// remembering the pop-up before it shows, banner listeners, failures, and
// opening the link. Only drawing the pop-up is replaced (the self-tests check
// the real one in the app).

import { describe, expect, it, vi } from 'vitest';
import type { Chat } from '../src/renderer/chat';
import { LATEST_RELEASE_API, type LatestRelease } from '../src/renderer/core/releases';
import type { AppPrefs, HttpRequest, HttpResponse, ReleaseInstallResult } from '../src/shared/ipc';
import { UpdateChecker } from '../src/renderer/ui/update-check';
import { GitHubChecks } from '../src/renderer/ui/github-checks';

interface Fake {
  requests: HttpRequest[];
  opened: string[];
  installs: string[];
  install: () => Promise<ReleaseInstallResult>;
  notified: string[];
  shown: string[];
  prefs: Partial<AppPrefs>;
  response: () => Promise<HttpResponse>;
  version: string;
  visible: boolean;
  fromStore: boolean;
}

function setup(over: Partial<Fake> = {}) {
  const fake: Fake = {
    requests: [],
    opened: [],
    installs: [],
    install: async () => ({ ok: true, message: 'Continue in the installer.' }),
    notified: [],
    shown: [],
    prefs: { releaseNotified: '' },
    response: async () => ok({ tag_name: 'v9.0.0', body: '### Summary\n- Big new thing\n- Bug fixes' }),
    version: '3.1.2',
    visible: true,
    fromStore: false,
    ...over,
  };
  const bridge = {
    http: (req: HttpRequest) => {
      fake.requests.push(req);
      return fake.response();
    },
    appInfo: async () => ({
      version: fake.version,
      platform: 'test',
      electron: '',
      chrome: '',
      visible: fake.visible,
      updatesFromStore: fake.fromStore,
    }),
    prefs: {
      get: async () => fake.prefs as AppPrefs,
      setReleaseNotified: (tag: string) => {
        fake.notified.push(tag);
        fake.prefs.releaseNotified = tag; // what the real bridge does
      },
    },
    openExternal: (url: string) => fake.opened.push(url),
    installRelease: (tag: string) => {
      fake.installs.push(tag);
      return fake.install();
    },
  };
  const chat = { bridge } as unknown as Chat;
  const checker = new UpdateChecker(chat, new GitHubChecks(bridge.http));
  // Drawing the pop-up needs a DOM: record it instead, and check it was remembered first.
  const view = checker as unknown as {
    showDialog: (r: LatestRelease) => void;
    dialog: Pick<HTMLElement, 'remove'> | null;
  };
  view.showDialog = (r) => {
    expect(fake.notified).toContain(r.tag);
    checker.closeDialog();
    view.dialog = { remove: vi.fn() };
    fake.shown.push(r.tag);
  };
  return { fake, checker, bridge };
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
    await vi.waitFor(() => expect(fake.requests).toHaveLength(1));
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

  it('closes an open notice when the latest published release rolls back', async () => {
    const { fake, checker } = setup();
    await checker.check();
    await checker.check();
    expect(checker.dialogOpen).toBe(true);

    fake.response = async () => ok({ tag_name: 'v8.0.0' });
    await checker.check();

    expect(checker.dialogOpen).toBe(false);
    expect(checker.latest?.tag).toBe('v8.0.0');
    expect(fake.shown).toEqual(['v9.0.0']);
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
    expect(fake.installs).toEqual([]);
  });

  it('keeps the cached release but respects a GitHub cooldown when its Update button is clicked', async () => {
    const { checker, fake } = setup();
    await checker.check();
    const cached = checker.latest!;
    fake.response = async () => ({
      ok: false,
      status: 429,
      body: '',
      contentType: '',
      githubRateLimit: { retryAfter: '90' },
    });
    await checker.check();
    await checker.install(cached);
    expect(fake.installs).toEqual([]);
    expect(checker.latest).toBe(cached);
    expect(checker.installState).toMatchObject({ phase: 'failed', message: expect.stringContaining('GitHub') });
  });

  it('applies limits first seen during native installer metadata checks to later discovery and installs', async () => {
    const { checker, fake } = setup();
    await checker.check();
    const release = checker.latest!;
    fake.install = async () => ({
      ok: false,
      message: 'Rate limited',
      githubResponse: {
        ok: false,
        status: 403,
        body: '{"message":"You have exceeded a secondary rate limit."}',
        githubRateLimit: {},
      },
    });
    await checker.install(release);
    await checker.check();
    await checker.install(release);
    expect(fake.requests).toHaveLength(1);
    expect(fake.installs).toEqual([release.tag]);
    expect(checker.latest).toBe(release);
  });

  it('only a click starts the installer, and both views share one pending attempt across checks', async () => {
    let finish!: (result: ReleaseInstallResult) => void;
    const { checker, fake } = setup({ install: () => new Promise((resolve) => (finish = resolve)) });
    await checker.check();
    expect(fake.installs).toEqual([]);
    const release = checker.latest!;
    const done = checker.install(release);
    expect(checker.installState).toMatchObject({ tag: release.tag, phase: 'preparing' });
    checker.closeDialog();
    await checker.check();
    await checker.install(checker.latest!);
    expect(fake.installs).toEqual([release.tag]);
    finish({ ok: true, message: 'Finish the update in the installer.' });
    await done;
    expect(checker.installState).toEqual({
      tag: release.tag,
      phase: 'handed-off',
      message: 'Finish the update in the installer.',
    });
    await checker.check();
    expect(fake.installs).toEqual([release.tag]);
    expect(fake.shown).toEqual([release.tag]);
    // A user who cancelled the OS installer can explicitly try again.
    fake.install = async () => ({ ok: true, message: 'Installer opened.' });
    await checker.install(release);
    expect(fake.installs).toEqual([release.tag, release.tag]);
  });

  it('keeps an actionable result on a cancellation or a bridge failure and permits retry', async () => {
    const { checker, fake } = setup({ install: async () => ({ ok: false, message: 'Installation was cancelled.' }) });
    await checker.check();
    const release = checker.latest!;
    await checker.install(release);
    expect(checker.installState).toMatchObject({ phase: 'failed', message: 'Installation was cancelled.' });
    fake.install = async () => {
      throw new Error('private implementation detail');
    };
    await checker.install(release);
    expect(checker.installState?.phase).toBe('failed');
    expect(checker.installState?.message).toContain('Try again');
    expect(checker.installState?.message).not.toContain('private');
    expect(fake.installs).toEqual([release.tag, release.tag]);
    expect(fake.shown).toEqual([release.tag]);
  });

  it('ignores actions for a stale release and serializes installs when a newer release arrives', async () => {
    let finish!: (result: ReleaseInstallResult) => void;
    const { checker, fake } = setup({ install: () => new Promise((resolve) => (finish = resolve)) });
    await checker.check();
    const older = checker.latest!;
    const pending = checker.install(older);
    fake.response = async () => ok({ tag_name: 'v9.1.0' });
    await checker.check();
    const latest = checker.latest!;
    await checker.install(latest);
    finish({ ok: false, message: 'Cancelled.' });
    await pending;
    await checker.install(older);
    expect(fake.installs).toEqual([older.tag]);
    fake.install = async () => ({ ok: true, message: 'Installer opened.' });
    await checker.install(latest);
    expect(fake.installs).toEqual([older.tag, latest.tag]);
    expect(checker.installState?.tag).toBe(latest.tag);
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

  it('a Microsoft Store copy never asks GitHub or shows a notice; the Store updates it', async () => {
    vi.useFakeTimers();
    try {
      const { fake, checker } = setup({ fromStore: true });
      checker.start();
      await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000 + 5_000);
      await checker.check();
      expect(fake.requests).toHaveLength(0);
      expect(fake.shown).toEqual([]);
      expect(checker.latest).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for the update source before the first lookup, including overlapping early checks', async () => {
    const { fake, checker, bridge } = setup({ fromStore: true });
    const info = await bridge.appInfo();
    let finish!: (value: typeof info) => void;
    const appInfo = vi
      .spyOn(bridge, 'appInfo')
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));

    const first = checker.check();
    const restored = checker.check({ onReturn: true });
    expect(fake.requests).toEqual([]);
    expect(appInfo).toHaveBeenCalledTimes(1);
    finish(info);
    await Promise.all([first, restored]);
    await checker.check();
    expect(fake.requests).toEqual([]);
    expect(fake.shown).toEqual([]);
    expect(fake.notified).toEqual([]);
    expect(checker.latest).toBeNull();
  });

  it('retries the update source after an app-info failure before contacting GitHub', async () => {
    const { fake, checker, bridge } = setup();
    vi.spyOn(bridge, 'appInfo').mockRejectedValueOnce(new Error('Unavailable'));
    await checker.check();
    expect(fake.requests).toEqual([]);
    await checker.check();
    expect(fake.requests).toHaveLength(1);
    expect(checker.latest?.tag).toBe('v9.0.0');
  });
});
