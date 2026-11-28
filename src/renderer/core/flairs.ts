import { isObject } from './protocol';
import type { ChatUser } from './user';

export interface Flair {
  name: string;
  label: string;
  description: string;
  hidden: boolean;
  priority: number;
  color: string;
  rainbowColor: boolean;
  image: string | null;
}

export function parseFlairs(json: unknown): Flair[] {
  if (!Array.isArray(json)) return [];
  return json.filter(isObject).flatMap((f) => {
    if (typeof f.name !== 'string') return [];
    const img = Array.isArray(f.image) && isObject(f.image[0]) ? f.image[0] : null;
    return [
      {
        name: f.name,
        label: typeof f.label === 'string' ? f.label : f.name,
        description: typeof f.description === 'string' ? f.description : '',
        hidden: f.hidden === true,
        priority: Number(f.priority) || 0,
        color: typeof f.color === 'string' ? f.color : '',
        rainbowColor: f.rainbowColor === true,
        image: img && typeof img.url === 'string' ? img.url : null,
      },
    ];
  });
}

export class FlairRegistry {
  list: Flair[] = [];
  map = new Map<string, Flair>();

  set(flairs: Flair[]): void {
    this.list = flairs;
    this.map = new Map(flairs.map((f) => [f.name, f]));
  }

  get(name: string): Flair | undefined {
    return this.map.get(name);
  }

  /** The flair that colours a username: lowest priority value with a colour. */
  colorFlair(user: ChatUser | null): Flair | undefined {
    if (!user) return undefined;
    return this.list
      .filter((flair) => user.features.includes(flair.name))
      .sort((a, b) => (a.priority - b.priority >= 0 ? 1 : -1))
      .find((f) => f.rainbowColor || f.color);
  }

  /** Flairs shown as icons next to a username, in the user's feature order. */
  forUser(user: ChatUser): Flair[] {
    return user.features.map((f) => this.map.get(f)).filter((f): f is Flair => !!f);
  }
}
