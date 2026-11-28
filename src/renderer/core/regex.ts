export const regexSlashCmd = /^\/([a-z0-9]+)[\s]?/i;
export const regexTime = /(?<number>\d+)(?<unit>s(econds?)?$|m(inutes?)?$|h(ours?)?$|d(ays?)?$)?/i;
export const nickMessageRegex = /(?=[@>]?)(\w{3,20})/g;
export const nickRegex = /^\w{3,20}$/;
export const nsfwRegex = /\bNSFW\b/i;
export const nsflRegex = /\bNSFL\b/i;
export const spoilersRegex = /\bSPOILERS\b/i;
export const youtubeIdRegex =
  /(?:youtube\.com\/(?:watch\?v=|shorts\/|live\/)|youtu\.be\/|#youtube\/)([A-Za-z0-9_-]{11})/;

export function escapeRegex(str: string): string {
  return str.trim().replace(/[-[\]/{}()*+?.\\^$|]/g, '\\$&');
}
