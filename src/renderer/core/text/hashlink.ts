// Adapted in part (hash-link conversion) from destinygg/chat-gui by destiny.gg,
// CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). See LICENSE.md.

// Converts stream/video URLs into destiny.gg Bigscreen hash links (#twitch/x).

export const RUMBLE_EMBED_ERROR = 'Rumble links have to be embed links - https://rumble.com/embed/<id>';
export const MISSING_ARG_ERROR = 'Missing argument';
export const INVALID_LINK_ERROR = 'Invalid link';
export const MISSING_VIDEO_ID_ERROR = 'Invalid Youtube link - Missing video id';

const hasHttp = /^http[s]?:\/{0,2}/;
const youtubeRegex = /^(?:shorts|live|embed)\/([A-Za-z0-9-_]{11})$/;
const twitchClipRegex = /^[^/]+\/clip\/([A-Za-z0-9-_]*)$/;
const twitchVODRegex = /^videos\/(\d+)$/;
const rumbleEmbedRegex = /^embed\/([a-z0-9]+)\/?$/;
const kickVODRegex = /^([\w-]+)\/videos\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;

export function convertToHashLink(urlString: string | undefined): string {
  if (!urlString) throw new Error(MISSING_ARG_ERROR);
  const url = new URL(urlString.match(hasHttp) ? urlString : `https://${urlString}`);
  const pathname = url.pathname.slice(1);
  let match: RegExpMatchArray | null;
  let timestamp: string | null;
  switch (url.hostname) {
    case 'www.twitch.tv':
    case 'twitch.tv':
      match = pathname.match(twitchClipRegex);
      if (match) return `#twitch-clip/${match[1]}`;
      match = pathname.match(twitchVODRegex);
      if (match) return `#twitch-vod/${match[1]}`;
      return `#twitch/${pathname}`;
    case 'clips.twitch.tv':
      return `#twitch-clip/${pathname}`;
    case 'www.youtube.com':
    case 'youtube.com': {
      match = pathname.match(youtubeRegex);
      timestamp = url.searchParams.get('t');
      const videoId = url.searchParams.get('v') ?? match?.[1];
      if (!videoId) throw new Error(MISSING_VIDEO_ID_ERROR);
      return timestamp ? `#youtube/${videoId}?t=${timestamp}` : `#youtube/${videoId}`;
    }
    case 'www.youtu.be':
    case 'youtu.be':
      timestamp = url.searchParams.get('t');
      return timestamp ? `#youtube/${pathname}?t=${timestamp}` : `#youtube/${pathname}`;
    case 'www.rumble.com':
    case 'rumble.com':
      match = pathname.match(rumbleEmbedRegex);
      if (match) return `#rumble/${match[1]}`;
      throw new Error(RUMBLE_EMBED_ERROR);
    case 'angelthump.com':
      return `#angelthump/${pathname}`;
    case 'www.kick.com':
    case 'kick.com':
      if (url.searchParams.has('clip')) throw new Error(INVALID_LINK_ERROR);
      match = pathname.match(kickVODRegex);
      if (match) return `#kick-vod/${match[1]}/${match[2]}`;
      return `#kick/${pathname}`;
    default:
      throw new Error(INVALID_LINK_ERROR);
  }
}

export function tryHashLink(url: string): string {
  try {
    return convertToHashLink(url);
  } catch {
    return '';
  }
}

/** `#platform/id` references typed directly in chat. */
export const BIGSCREEN_HASH_REGEX =
  /(^|\s)(#(kick|kick-vod|twitch|twitch-vod|twitch-clip|youtube|youtube-live|facebook|rumble|vimeo|angelthump)\/([\w\d]{3,64}\/videos\/\d{10,20}|[\w-]{3,64}\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}|[\w-]{3,64}|\w{7}\/\?pub=\w{5})(?:\?t=(\d+)s?)?)\b/g;
