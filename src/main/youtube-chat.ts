// Reading a YouTube live chat with the official YouTube Data API v3 and the
// user's own API key (power-user chats, see docs/ARCHITECTURE.md › Other chats).
//
// 1. `videos.list` (1 quota unit) gives the stream's `activeLiveChatId`. It's
//    only there while the video is live with chat on; otherwise we check again
//    every minute.
// 2. `liveChatMessages.list` (5 units) returns new messages, `nextPageToken`
//    and `pollingIntervalMillis`. We wait at least that long, and at least the
//    user's chosen interval, so a day's quota (10,000 units) lasts.
//
// `liveChatMessages.streamList` would be faster, but its plain-HTTP framing
// isn't documented (only gRPC is), so this uses the documented polling.
// The key travels in the `X-Goog-Api-Key` header, never in a URL. Everything
// here except the HTTP call is plain logic, unit-tested with fake responses.

import { youtubeNameKey } from '../shared/moderation';
import { normalizeExternalMessage, type ExternalChatMessage, type ExternalStatus } from '../shared/external-chats';

export const YOUTUBE_API = 'https://www.googleapis.com/youtube/v3';

export interface ApiResponse {
  /** HTTP status; 0 when the request failed (offline, timeout). */
  status: number;
  body: unknown;
}

export interface YouTubeDeps {
  get(url: string, apiKey: string): Promise<ApiResponse>;
  onMessages(messages: ExternalChatMessage[]): void;
  onStatus(status: ExternalStatus): void;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
}

/** Lines shown from the backlog YouTube sends first (up to 75), so turning it on doesn't flood the chat. */
const BACKLOG_LINES = 20;
const NOT_LIVE_RETRY_MS = 60_000;
const QUOTA_RETRY_MS = 1_800_000; // 30 minutes
const NETWORK_RETRY_MIN_MS = 5_000;
const NETWORK_RETRY_MAX_MS = 60_000;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** Google's error reason (`keyInvalid`, `quotaExceeded`, `liveChatEnded`, …) and message. */
export function apiError(body: unknown): { reason: string; message: string } {
  const error = record(record(body).error);
  const first = record(Array.isArray(error.errors) ? error.errors[0] : null);
  const details = Array.isArray(error.details) ? error.details.map(record) : [];
  const detailReason = details.map((d) => d.reason).find((r) => typeof r === 'string');
  const reason = typeof first.reason === 'string' ? first.reason : typeof detailReason === 'string' ? detailReason : '';
  return { reason, message: typeof error.message === 'string' ? error.message : '' };
}

/** From `videos.list`: the live chat id and title, or why there's none. */
export function parseVideo(
  body: unknown,
): { ok: true; chatId: string; title: string } | { ok: false; why: 'not-found' | 'not-live' } {
  const items = record(body).items;
  const item = record(Array.isArray(items) ? items[0] : null);
  if (!item.id) return { ok: false, why: 'not-found' };
  const chatId = record(item.liveStreamingDetails).activeLiveChatId;
  const title = record(item.snippet).title;
  if (typeof chatId !== 'string' || !chatId) return { ok: false, why: 'not-live' };
  return { ok: true, chatId, title: typeof title === 'string' ? title : '' };
}

// Name colours by role, so owners, moderators and members stand out as on YouTube.
const ROLE_COLORS = { owner: '#ffd600', moderator: '#5e84f1', member: '#2ba640' } as const;

/** One `liveChatMessages` item as a chat line; null for events that aren't lines (deletions, bans, polls). */
export function toChatMessage(item: unknown): ExternalChatMessage | null {
  const it = record(item);
  const snippet = record(it.snippet);
  const author = record(it.authorDetails);
  const type = snippet.type;
  if (snippet.hasDisplayContent === false) return null;
  if (['tombstone', 'userBannedEvent', 'pollEvent', 'chatEndedEvent'].includes(type as string)) return null;
  const text =
    type === 'textMessageEvent'
      ? (record(snippet.textMessageDetails).messageText ?? snippet.displayMessage)
      : snippet.displayMessage;
  const color = author.isChatOwner
    ? ROLE_COLORS.owner
    : author.isChatModerator
      ? ROLE_COLORS.moderator
      : author.isChatSponsor
        ? ROLE_COLORS.member
        : null;
  const published = typeof snippet.publishedAt === 'string' ? Date.parse(snippet.publishedAt) : NaN;
  return normalizeExternalMessage({
    source: 'youtube',
    id: it.id,
    user: { name: author.displayName, color },
    text,
    timestamp: Number.isFinite(published) ? published : undefined,
  });
}

/** From `liveChatMessages.list`: the lines, where to continue, how long to wait, and whether the stream ended. */
export function parseMessages(body: unknown): {
  messages: ExternalChatMessage[];
  nextPageToken: string | null;
  waitMs: number;
  offline: boolean;
} {
  const b = record(body);
  const items = Array.isArray(b.items) ? b.items : [];
  const wait = typeof b.pollingIntervalMillis === 'number' && b.pollingIntervalMillis > 0 ? b.pollingIntervalMillis : 0;
  return {
    messages: items.map(toChatMessage).filter((m): m is ExternalChatMessage => m !== null),
    nextPageToken: typeof b.nextPageToken === 'string' && b.nextPageToken ? b.nextPageToken : null,
    waitMs: Math.min(wait, 5 * 60_000),
    offline: typeof b.offlineAt === 'string' && b.offlineAt !== '',
  };
}

/**
 * Who wrote in a `liveChatMessages.list` page: display name and channel id.
 * Moderation needs the channel id; the user types the name.
 */
export function authorsOf(body: unknown): { name: string; channelId: string }[] {
  const items = record(body).items;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    const author = record(record(item).authorDetails);
    const { displayName: name, channelId } = author;
    return typeof name === 'string' && name && typeof channelId === 'string' && /^UC[\w-]{22}$/.test(channelId)
      ? [{ name, channelId }]
      : [];
  });
}

/** How many names DGGr keeps for /ban and /timeout. */
const MAX_AUTHORS = 5000;

export interface YouTubeStart {
  videoId: string;
  apiKey: string;
  /** The user's minimum time between message checks. */
  minIntervalMs: number;
}

export class YouTubeChatReader {
  private run = 0;
  private timer: unknown = null;
  private options: YouTubeStart | null = null;
  private failures = 0;
  private lastStatus = '';

  constructor(private readonly deps: YouTubeDeps) {}

  get running(): boolean {
    return this.options !== null;
  }

  /** The live chat being read, once found (sending goes to the same one). */
  get liveChatId(): string | null {
    return this.options ? this.chatId : null;
  }
  private chatId: string | null = null;

  start(options: YouTubeStart): void {
    this.stop();
    this.options = options;
    const run = ++this.run;
    this.status('connecting', 'Looking up the YouTube stream…');
    void this.resolve(run);
  }

  stop(): void {
    this.run++;
    this.options = null;
    this.clearChat();
    this.failures = 0;
    this.lastStatus = '';
    if (this.timer !== null) this.deps.clearTimer(this.timer);
    this.timer = null;
  }

  private later(run: number, ms: number, step: () => Promise<void>): void {
    if (run !== this.run) return;
    this.timer = this.deps.setTimer(() => {
      this.timer = null;
      if (run === this.run) void step();
    }, ms);
  }

  private status(state: ExternalStatus['state'], detail: string): void {
    const key = `${state}|${detail}`;
    if (key === this.lastStatus) return;
    this.lastStatus = key;
    this.deps.onStatus({ source: 'youtube', state, detail });
  }

  private clearChat(): void {
    this.chatId = null;
    this.authors.clear();
  }

  private findChatAgain(run: number, detail: string): void {
    this.clearChat();
    this.status('waiting', detail);
    this.later(run, NOT_LIVE_RETRY_MS, () => this.resolve(run));
  }

  private async get(run: number, url: string): Promise<ApiResponse | null> {
    const options = this.options;
    if (!options) return null;
    let response: ApiResponse;
    try {
      response = await this.deps.get(url, options.apiKey);
    } catch {
      response = { status: 0, body: null };
    }
    return run === this.run ? response : null;
  }

  /**
   * Errors shared by both calls. Returns true when it handled the response
   * (scheduled a retry or stopped).
   */
  private handleError(run: number, response: ApiResponse, retry: () => Promise<void>): boolean {
    if (response.status >= 200 && response.status < 300) return false;
    const { reason } = apiError(response.body);
    if (response.status === 0 || response.status >= 500) {
      this.failures++;
      const ms = Math.min(NETWORK_RETRY_MIN_MS * 2 ** (this.failures - 1), NETWORK_RETRY_MAX_MS);
      this.status('waiting', `Can't reach YouTube. Trying again in ${Math.round(ms / 1000)} seconds.`);
      this.later(run, ms, retry);
      return true;
    }
    if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
      this.status(
        'error',
        'Your YouTube API quota for today is used up. It resets at midnight Pacific Time; DGGr checks again every 30 minutes.',
      );
      this.later(run, QUOTA_RETRY_MS, retry);
      return true;
    }
    if (reason === 'rateLimitExceeded' || response.status === 429) {
      this.later(run, Math.max(this.options?.minIntervalMs ?? 10_000, 10_000) * 2, retry);
      return true;
    }
    if (
      reason === 'keyInvalid' ||
      reason === 'API_KEY_INVALID' ||
      reason === 'accessNotConfigured' ||
      reason === 'SERVICE_DISABLED' ||
      reason === 'forbidden' ||
      response.status === 400 ||
      response.status === 401 ||
      response.status === 403
    ) {
      const detail =
        reason === 'accessNotConfigured' || reason === 'SERVICE_DISABLED'
          ? 'The YouTube Data API v3 isn’t turned on in your Google Cloud project. Turn it on, then turn YouTube chat off and on again.'
          : 'Google didn’t accept your YouTube API key. Check it in Settings › Power user.';
      this.options = null; // needs the user; starting again happens when they change something
      this.clearChat();
      this.status('error', detail);
      return true;
    }
    this.status('waiting', 'YouTube answered with an error. Trying again in a minute.');
    this.later(run, NOT_LIVE_RETRY_MS, retry);
    return true;
  }

  private async resolve(run: number): Promise<void> {
    const options = this.options;
    if (!options) return;
    const url = `${YOUTUBE_API}/videos?part=liveStreamingDetails,snippet&id=${encodeURIComponent(options.videoId)}`;
    const response = await this.get(run, url);
    if (!response || this.handleError(run, response, () => this.resolve(run))) return;
    this.failures = 0;
    const video = parseVideo(response.body);
    if (!video.ok) {
      this.findChatAgain(
        run,
        video.why === 'not-found'
          ? 'That YouTube video wasn’t found. Checking again in a minute.'
          : 'That stream isn’t live with chat on right now. Checking again every minute.',
      );
      return;
    }
    this.chatId = video.chatId;
    void this.poll(run, video.chatId, video.title, null);
  }

  private readonly authors = new Map<string, string>();

  private rememberAuthor(name: string, channelId: string): void {
    const key = youtubeNameKey(name);
    this.authors.delete(key); // most recent last, so the oldest are dropped first
    this.authors.set(key, channelId);
    if (this.authors.size > MAX_AUTHORS) this.authors.delete(this.authors.keys().next().value!);
  }

  /** The channel id of someone who wrote in a chat DGGr read, by display name; null if not seen. */
  channelIdOf(name: string): string | null {
    return this.authors.get(youtubeNameKey(name)) ?? null;
  }

  private async poll(run: number, chatId: string, title: string, pageToken: string | null): Promise<void> {
    const options = this.options;
    if (!options) return;
    let url = `${YOUTUBE_API}/liveChat/messages?part=id,snippet,authorDetails&maxResults=200&liveChatId=${encodeURIComponent(chatId)}`;
    if (pageToken) url += `&pageToken=${encodeURIComponent(pageToken)}`;
    const response = await this.get(run, url);
    if (!response) return;
    const { reason } = apiError(response.body);
    if (['liveChatEnded', 'liveChatNotFound', 'liveChatDisabled'].includes(reason)) {
      this.findChatAgain(run, 'The YouTube stream’s chat has ended. Checking for it again every minute.');
      return;
    }
    if (this.handleError(run, response, () => this.poll(run, chatId, title, pageToken))) return;
    this.failures = 0;
    const page = parseMessages(response.body);
    if (!page.offline) {
      for (const author of authorsOf(response.body)) this.rememberAuthor(author.name, author.channelId);
      this.status('live', title ? `Reading the chat of “${title}”.` : 'Reading the YouTube chat.');
    }
    const lines = pageToken === null ? page.messages.slice(-BACKLOG_LINES) : page.messages;
    if (lines.length) this.deps.onMessages(lines);
    if (page.offline) {
      this.findChatAgain(run, 'The YouTube stream has ended. Checking for it again every minute.');
      return;
    }
    const wait = Math.max(page.waitMs, options.minIntervalMs);
    this.later(run, wait, () => this.poll(run, chatId, title, page.nextPageToken ?? pageToken));
  }
}
