// destiny.gg chat wire protocol: every frame is `EVENTNAME <json or text>`.

export interface UserData {
  id?: number;
  nick: string;
  roles?: string[];
  features?: string[];
  createdDate?: string;
  watching?: { platform: string; id: string } | null;
  subscription?: { tier: number; source?: string } | null;
  patreonMember?: boolean;
  photo?: string | null;
  bio?: string | null;
  gender?: string | null;
  age?: string | null;
}

export interface MsgData extends UserData {
  timestamp: number;
  data: string;
  uuid?: string;
}

export interface Frame {
  event: string;
  data: unknown;
}

export function parseFrame(raw: string): Frame {
  const text = String(raw);
  const event = text.split(' ', 1)[0]!.toUpperCase();
  const payload = text.substring(event.length + 1);
  let data: unknown;
  try {
    data = JSON.parse(payload);
  } catch {
    data = payload;
  }
  return { event, data };
}

export function buildFrame(event: string, data: unknown): string {
  const payload = typeof data === 'string' ? data : JSON.stringify(data);
  return `${event} ${payload}`;
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
