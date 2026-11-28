import type { HttpRequest, HttpResponse } from '../../shared/ipc';
import { isObject } from './protocol';

export type Fetcher = (request: HttpRequest) => Promise<HttpResponse>;

const CSRF = { 'X-CSRF-Guard': 'YEE' };

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface Conversation {
  userId: number | null;
  username: string;
  unread: number;
  lastMessage: string;
  timestamp: number | string | null;
  lastMessageFromMe: boolean;
}

export interface ConversationPage {
  results: Conversation[];
  more: boolean;
  nextPageOffset: { timestamp: string | number; id: string | number } | null;
}

/** Every HTTP endpoint the chat uses, routed through the main process. */
export class Api {
  constructor(
    private readonly fetcher: Fetcher,
    public origin = 'https://www.destiny.gg',
  ) {}

  async request(req: HttpRequest): Promise<HttpResponse> {
    return this.fetcher(req);
  }

  async getJson(url: string, credentials = true): Promise<unknown> {
    const res = await this.fetcher({ url, credentials });
    if (!res.ok) throw new ApiError(`HTTP ${res.status}`, res.status);
    try {
      return JSON.parse(res.body);
    } catch {
      throw new ApiError('Invalid JSON', res.status);
    }
  }

  private async dggJson(path: string, init: Omit<HttpRequest, 'url'> = {}): Promise<{ status: number; data: unknown }> {
    const res = await this.fetcher({ url: `${this.origin}${path}`, credentials: true, ...init });
    let data: unknown = null;
    try {
      data = JSON.parse(res.body);
    } catch {
      data = null;
    }
    return { status: res.status, data };
  }

  async getSettings(): Promise<[string, unknown][] | null> {
    const { status, data } = await this.dggJson('/api/chat/me/settings');
    return status === 200 && Array.isArray(data) ? (data as [string, unknown][]) : null;
  }

  async saveSettings(entries: [string, unknown][]): Promise<boolean> {
    const res = await this.fetcher({
      url: `${this.origin}/api/chat/me/settings`,
      method: 'POST',
      credentials: true,
      headers: { ...CSRF, 'Content-Type': 'application/json' },
      body: JSON.stringify(entries),
    });
    return res.ok;
  }

  /** Returns null when the user doesn't exist. */
  async userInfo(username: string): Promise<Record<string, unknown> | null> {
    const res = await this.fetcher({
      url: `${this.origin}/api/chat/userinfo?username=${encodeURIComponent(username)}`,
      credentials: false,
    });
    if (res.status === 404) return null;
    let body: unknown;
    try {
      body = JSON.parse(res.body);
    } catch {
      throw new ApiError('Invalid JSON', res.status);
    }
    if (!res.ok) {
      const message = isObject(body) && typeof body.message === 'string' ? body.message : 'Failed to fetch user info';
      throw new ApiError(message, res.status);
    }
    // { success, message, data: { id, nick, roles, features, createdDate, ... }, error }
    if (!isObject(body)) return null;
    return isObject(body.data) ? body.data : null;
  }

  async stalk(
    username: string,
    limit: number,
  ): Promise<{ nick: string; lines: { text: string; timestamp: number }[] } | null> {
    const { status, data } = await this.dggJson(
      `/api/chat/stalk?username=${encodeURIComponent(username)}&limit=${encodeURIComponent(String(limit))}`,
    );
    if (status === 401 || status === 403) throw new ApiError('needlogin', status);
    if (!isObject(data) || !data.success || !isObject(data.data) || !Array.isArray(data.data.lines)) return null;
    return {
      nick: String(data.data.nick ?? username),
      lines: data.data.lines
        .filter(isObject)
        .map((l) => ({ text: String(l.text ?? ''), timestamp: Number(l.timestamp) })),
    };
  }

  async mentions(username: string, limit: number): Promise<{ nick: string; text: string; date: number }[] | null> {
    const { status, data } = await this.dggJson(
      `/api/chat/mentions?username=${encodeURIComponent(username)}&limit=${encodeURIComponent(String(limit))}`,
    );
    if (status === 401 || status === 403) throw new ApiError('needlogin', status);
    if (!isObject(data) || !data.success || !Array.isArray(data.data)) return null;
    return data.data
      .filter(isObject)
      .map((m) => ({ nick: String(m.nick ?? ''), text: String(m.text ?? ''), date: Number(m.date) }));
  }

  async banInfo(): Promise<unknown> {
    const { status, data } = await this.dggJson('/api/chat/me/ban');
    if (status === 0) throw new ApiError('network', 0);
    return data;
  }

  async unreadCount(): Promise<number> {
    const { data } = await this.dggJson('/api/messages/unread-count');
    return isObject(data) && isObject(data.data) ? Number(data.data.count) || 0 : 0;
  }

  async conversations(search: string, cursor: ConversationPage['nextPageOffset']): Promise<ConversationPage> {
    const params = new URLSearchParams();
    if (cursor) {
      params.set('last-timestamp', String(cursor.timestamp));
      params.set('last-id', String(cursor.id));
    }
    if (search) params.set('search', search);
    const qs = params.toString();
    const empty: ConversationPage = { results: [], more: false, nextPageOffset: null };
    try {
      const { data } = await this.dggJson(`/api/messages/conversations${qs ? `?${qs}` : ''}`);
      const page = isObject(data) && isObject(data.data) ? data.data : null;
      if (!page || !Array.isArray(page.results)) return empty;
      return {
        results: page.results.filter(isObject).map((d) => ({
          userId: typeof d.userId === 'number' ? d.userId : null,
          username: String(d.username ?? ''),
          unread: Number(d.unread) || 0,
          lastMessage: String(d.lastMessage ?? ''),
          timestamp: (d.timestamp as string | number | null) ?? null,
          lastMessageFromMe: d.lastMessageFromMe === true,
        })),
        more: page.more === true,
        nextPageOffset: isObject(page.nextPageOffset)
          ? {
              timestamp: page.nextPageOffset.timestamp as string | number,
              id: page.nextPageOffset.id as string | number,
            }
          : null,
      };
    } catch {
      return empty;
    }
  }

  /** Loads a whisper conversation (also marks it read on the server). */
  async inbox(
    username: string,
  ): Promise<{ from: string; message: string; timestamp: string | number }[] | { error: string }> {
    const { data } = await this.dggJson(`/api/messages/usr/${encodeURIComponent(username)}/inbox`);
    if (isObject(data) && typeof data.error === 'string') return { error: data.error };
    if (!Array.isArray(data)) throw new ApiError('bad inbox', 0);
    return data.filter(isObject).map((e) => ({
      from: String(e.from ?? ''),
      message: String(e.message ?? ''),
      timestamp: e.timestamp as string | number,
    }));
  }

  async markMessageOpen(messageId: string | number): Promise<void> {
    await this.fetcher({
      url: `${this.origin}/api/messages/msg/${encodeURIComponent(String(messageId))}/open`,
      method: 'POST',
      credentials: true,
      headers: CSRF,
    });
  }

  async host(url: string, displayName?: string, title?: string): Promise<{ success: boolean; message?: string }> {
    const { data } = await this.dggJson('/api/stream/host', {
      method: 'POST',
      headers: { ...CSRF, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, displayName, title }),
    });
    return isObject(data)
      ? { success: data.success === true, message: String(data.message ?? '') }
      : { success: false };
  }

  async unhost(): Promise<{ success: boolean; message?: string }> {
    const { data } = await this.dggJson('/api/stream/unhost', { method: 'POST', headers: CSRF });
    return isObject(data)
      ? { success: data.success === true, message: String(data.message ?? '') }
      : { success: false };
  }

  /** Recent messages from rustlesearch.dev, newest first. */
  async rustleLogs(username: string): Promise<{ username: string; text: string; timestamp: number }[]> {
    const url = new URL('https://api-v2.rustlesearch.dev/anon/search');
    url.searchParams.set('username', username);
    url.searchParams.set('channel', 'Destinygg');
    const data = await this.getJson(url.toString(), false);
    if (!isObject(data) || data.type !== 'Success' || !isObject(data.data) || !Array.isArray(data.data.messages)) {
      throw new ApiError(isObject(data) && typeof data.error === 'string' ? data.error : 'search failed', 0);
    }
    return data.data.messages.filter(isObject).map((m) => ({
      username: String(m.username ?? ''),
      text: String(m.text ?? ''),
      timestamp: new Date(String(m.ts)).getTime(),
    }));
  }

  async youtubeOEmbed(id: string): Promise<{ title: string; author_name: string; thumbnail_url: string }> {
    const url = new URL('https://www.youtube.com/oembed');
    url.searchParams.set('url', `https://youtu.be/${id}`);
    const data = await this.getJson(url.toString(), false);
    if (!isObject(data)) throw new ApiError('bad oembed', 0);
    return {
      title: String(data.title ?? ''),
      author_name: String(data.author_name ?? ''),
      thumbnail_url: String(data.thumbnail_url ?? ''),
    };
  }

  async xPost(id: string): Promise<Record<string, unknown>> {
    const data = await this.getJson(`https://api.fxtwitter.com/status/${encodeURIComponent(id)}`, false);
    if (!isObject(data) || !isObject(data.tweet)) throw new ApiError(`Post not found: ${id}`, 404);
    return data.tweet;
  }
}
