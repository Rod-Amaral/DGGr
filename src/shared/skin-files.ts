// Limits and checks for skin files, shared by the renderer (which validates a
// skin fully, src/renderer/core/skins/model.ts) and the code that stores and
// opens skin files (desktop main process, Android plugin). A skin file is
// untrusted data: it can come from anyone.

/** Skin ids are file names on disk, so only a safe, short alphabet. */
export const SKIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Largest skin file the app saves, opens or imports. */
export const MAX_SKIN_FILE_BYTES = 8 * 1024 * 1024;

/** Most skins the app keeps (each one is a file). */
export const MAX_SKINS = 100;

export type SkinImageKind = 'background' | 'icon' | 'emote';

/** Largest image (decoded bytes) per use. */
export const MAX_IMAGE_BYTES: Record<SkinImageKind, number> = {
  background: 3 * 1024 * 1024,
  icon: 128 * 1024,
  emote: 512 * 1024,
};

export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

/** The image type from its first bytes (not the file name), or null if it isn't one we accept. */
export function sniffImageMime(b: Uint8Array): ImageMime | null {
  const at = (i: number, ...bytes: number[]) => bytes.every((v, j) => b[i + j] === v);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

/** A file name for an exported skin: `<name>.dggr-skin.json`, safe on every OS. */
export function skinFileName(name: string): string {
  const cleaned = name
    .replace(/\.dggr-skin\.json$/i, '')
    .replace(/[^\p{L}\p{N} _-]+/gu, '')
    .trim()
    .replace(/\s+/g, ' ');
  const base = [...cleaned].slice(0, 60).join('').trimEnd() || 'skin';
  // Windows reserves device names even when they have an extension.
  const reserved = /^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³])$/i.test(base);
  return `${reserved ? '_' : ''}${base}.dggr-skin.json`;
}
