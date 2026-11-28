import type { Api } from '../api';
import { isObject } from '../protocol';
import type { Emote, EmoteProvider } from './registry';

export function parseDggEmotes(json: unknown): Emote[] {
  if (!Array.isArray(json)) return [];
  const out: Emote[] = [];
  for (const raw of json) {
    if (!isObject(raw) || typeof raw.prefix !== 'string') continue;
    const img = Array.isArray(raw.image) && isObject(raw.image[0]) ? raw.image[0] : null;
    out.push({
      prefix: raw.prefix,
      provider: 'dgg',
      render: 'css',
      image:
        img && typeof img.url === 'string'
          ? {
              url: img.url,
              width: Number(img.width) || 0,
              height: Number(img.height) || 0,
              mime: String(img.mime ?? ''),
            }
          : null,
      minimumSubTier: Number(raw.minimumSubTier) || 0,
      patreonOnly: raw.patreonOnly === true,
      creator: typeof raw.creator === 'string' ? raw.creator : '',
      twitch: raw.twitch === true,
    });
  }
  return out;
}

/** destiny.gg's own emotes: list from emotes.json, drawing from emotes.css. */
export class DggEmoteProvider implements EmoteProvider {
  readonly id = 'dgg';

  constructor(
    private readonly api: Api,
    private readonly cdn: () => { base: string; cacheKey: string },
  ) {}

  async load(): Promise<Emote[]> {
    const { base, cacheKey } = this.cdn();
    const json = await this.api.getJson(`${base}/emotes/emotes.json?_=${encodeURIComponent(cacheKey)}`, false);
    const emotes = parseDggEmotes(json);
    if (emotes.length === 0) throw new Error('no emotes');
    return emotes;
  }

  stylesheets(): string[] {
    const { base, cacheKey } = this.cdn();
    return [`${base}/emotes/emotes.css?_=${encodeURIComponent(cacheKey)}`];
  }
}
