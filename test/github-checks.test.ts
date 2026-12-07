import { afterEach, describe, expect, it, vi } from 'vitest';
import { GitHubChecks } from '../src/renderer/ui/github-checks';
import type { HttpResponse } from '../src/shared/ipc';

const request = { url: 'https://api.github.com/repos/Rod-Amaral/DGGr/releases/latest' };
const now = Date.UTC(2026, 11, 6);
const response = (status: number, hints?: HttpResponse['githubRateLimit'], message = ''): HttpResponse => ({
  ok: status >= 200 && status < 300,
  status,
  body: JSON.stringify({ message }),
  contentType: 'application/json',
  githubRateLimit: hints,
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('shared GitHub REST cooldown', () => {
  it.each([
    [response(429, { retryAfter: '120' }), 120_000],
    [response(403, { retryAfter: new Date(now + 90_000).toUTCString() }), 90_000],
    [response(403, { remaining: '0', reset: String(now / 1000 + 300), retryAfter: '4' }), 300_000],
    [response(200, { remaining: '0', reset: String(now / 1000 + 120) }), 120_000],
    [
      response(403, { remaining: '1', reset: String(now / 1000 + 300) }, 'You have exceeded a secondary rate limit.'),
      60_000,
    ],
    [response(429, { retryAfter: 'invalid', reset: 'bad', remaining: '0' }), 60_000],
  ] as const)(
    'honors provider timing, returns the current response, and resumes at its deadline %#',
    async (first, wait) => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      const http = vi.fn().mockResolvedValueOnce(first).mockResolvedValue(response(200));
      const github = new GitHubChecks(http);
      expect(await github.get(request)).toBe(first);
      expect(github.retryAt()).toBe(now + wait);
      clock.mockReturnValue(now + wait - 1);
      expect(await github.get(request)).toBeNull();
      clock.mockReturnValue(now + wait);
      expect((await github.get(request))?.ok).toBe(true);
      expect(github.retryAt()).toBe(0);
      expect(http).toHaveBeenCalledTimes(2);
    },
  );

  it('distinguishes permission errors and increases the delay on successive secondary limits', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const http = vi
      .fn()
      .mockResolvedValueOnce(
        response(403, { remaining: '50', reset: String(now / 1000 + 300) }, 'Resource not accessible'),
      )
      .mockResolvedValue(response(403, undefined, 'You have exceeded a secondary rate limit.'));
    const github = new GitHubChecks(http);
    await github.get(request);
    expect(github.retryAt()).toBe(0);
    await github.get(request);
    expect(github.retryAt()).toBe(now + 60_000);
    clock.mockReturnValue(now + 60_000);
    await github.get(request);
    expect(github.retryAt()).toBe(now + 180_000);
  });

  it('shares an in-flight limit across windows, including with another checker after a restart', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const map = new Map<string, string>();
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => map.set(k, v),
      removeItem: (k: string) => map.delete(k),
    });
    let queue = Promise.resolve();
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, fn: () => Promise<unknown>) => {
          const result = queue.then(fn);
          queue = result.then(() => {});
          return result;
        },
      },
    });
    const http = vi.fn().mockResolvedValue(response(429, { retryAfter: '3600' }));
    const [first, second] = await Promise.all([
      new GitHubChecks(http).get(request),
      new GitHubChecks(http).get(request),
    ]);
    expect(first?.status).toBe(429);
    expect(second).toBeNull();
    expect(await new GitHubChecks(http).get(request)).toBeNull();
    expect(http).toHaveBeenCalledTimes(1);
  });

  it('keeps throttling in memory if persistence is unavailable', async () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('unavailable');
      },
    });
    const http = vi.fn().mockResolvedValue(response(429));
    const github = new GitHubChecks(http);
    await github.get(request);
    await github.get(request);
    expect(http).toHaveBeenCalledTimes(1);
  });
});
