// Release metadata and both policy documents share GitHub's anonymous REST quota.
import type { HttpRequest, HttpResponse } from '../../shared/ipc';

const KEY = 'dggr.github-rate-limit';
const MINUTE = 60_000;
type RateResponse = Pick<HttpResponse, 'ok' | 'status' | 'body' | 'githubRateLimit'>;
interface Cooldown {
  until: number;
  failures: number;
}

function delayUntil(header: string | undefined, now: number): number {
  if (!header) return 0;
  const value = header.trim();
  const time = /^\d+$/.test(value) ? now + Number(value) * 1000 : /^[A-Za-z]{3}/.test(value) ? Date.parse(value) : 0;
  return Number.isSafeInteger(time) && time > now ? time : 0;
}

function rateLimitedMessage(body: string): boolean {
  try {
    const message: unknown = JSON.parse(body)?.message;
    return (
      typeof message === 'string' &&
      /\b(?:secondary rate limit|api rate limit exceeded|abuse detection mechanism)\b/i.test(message)
    );
  } catch {
    return false;
  }
}

function nextCooldown(response: RateResponse, previous: Cooldown | null, now: number): Cooldown | null {
  const hints = response.githubRateLimit;
  const retry = delayUntil(hints?.retryAfter, now);
  const remainingZero = hints?.remaining?.trim() === '0';
  const resetSeconds = hints?.reset?.trim() ?? '';
  const reset = remainingZero && /^\d+$/.test(resetSeconds) ? Number(resetSeconds) * 1000 : 0;
  const until = Math.max(retry, Number.isSafeInteger(reset) && reset > now ? reset : 0);
  const limited =
    response.status === 429 || (response.status === 403 && (remainingZero || rateLimitedMessage(response.body)));
  if (!limited && !until) return response.ok ? null : previous;
  const failures = Math.min(7, (previous?.failures ?? 0) + 1);
  // A known reset or Retry-After wins. Secondary limits without timing hints start at a minute and back off on recurrence.
  return { until: until || now + MINUTE * 2 ** (failures - 1), failures };
}

export class GitHubChecks {
  private memory: Cooldown | null = null;
  private pending = Promise.resolve();
  private unsaved = false;

  constructor(
    private readonly http: (request: HttpRequest) => Promise<HttpResponse>,
    private readonly key = KEY,
  ) {}

  private read(): Cooldown | null {
    if (typeof window === 'undefined' || this.unsaved) return this.memory;
    try {
      const raw = localStorage.getItem(this.key);
      if (!raw) return null;
      const state = JSON.parse(raw);
      return Number.isSafeInteger(state?.until) &&
        state.until > 0 &&
        Number.isSafeInteger(state.failures) &&
        state.failures >= 1 &&
        state.failures <= 7
        ? state
        : null;
    } catch {
      return this.memory;
    }
  }

  private write(state: Cooldown | null): void {
    this.memory = state;
    if (typeof window === 'undefined') return;
    try {
      if (state) localStorage.setItem(this.key, JSON.stringify(state));
      else localStorage.removeItem(this.key);
      this.unsaved = false;
    } catch {
      this.unsaved = true;
      // Storage can be unavailable. The open app still observes GitHub's cooldown.
    }
  }

  retryAt(): number {
    return this.read()?.until ?? 0;
  }

  get(request: HttpRequest): Promise<HttpResponse | null> {
    return this.locked(async () => {
      if (this.retryAt() > Date.now()) return null;
      const response = await this.http(request);
      this.observe(response);
      return response;
    });
  }

  /** A native install checks GitHub metadata first but can then wait for a download or OS prompt. */
  async run<T>(action: () => Promise<T>, rateResponse: (result: T) => RateResponse | undefined): Promise<T | null> {
    const start = await this.locked(async () => (this.retryAt() > Date.now() ? null : { pending: action() }));
    if (!start) return null;
    const result = await start.pending;
    const response = rateResponse(result);
    if (response) await this.locked(async () => this.observe(response));
    return result;
  }

  private observe(response: RateResponse): void {
    const previous = this.read();
    const now = Date.now();
    const next = nextCooldown(response, previous, now);
    // A native result may arrive after a newer quota response from another check.
    if (previous && previous.until > now && (!next || next.until <= previous.until)) return;
    if (next !== previous) this.write(next);
  }

  private locked<T>(run: () => Promise<T>): Promise<T> {
    // Desktop windows share this origin, so a response is recorded before another window can make a request.
    if (typeof window !== 'undefined' && navigator.locks) return navigator.locks.request(this.key, run);
    const result = this.pending.then(run);
    this.pending = result.then(
      () => {},
      () => {},
    );
    return result;
  }
}
