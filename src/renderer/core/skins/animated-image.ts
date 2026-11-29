import { sniffImageMime } from '../../../shared/skin-files';

// Keep the original timing, frames, palette and transparency. Copying the entire
// container would also copy text, location, EXIF and other identifying metadata.
const PNG_CHUNKS = new Set(['IHDR', 'PLTE', 'tRNS', 'cHRM', 'gAMA', 'sRGB', 'acTL', 'fcTL', 'fdAT', 'IDAT', 'IEND']);
const WEBP_FRAME_CHUNKS = new Set(['ALPH', 'VP8 ', 'VP8L']);

function chunkType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

function cleanPng(bytes: Uint8Array, view: DataView): Uint8Array | null {
  let animated = false;
  let written = 8;
  for (let read = 8; read + 12 <= bytes.length;) {
    const type = chunkType(bytes, read + 4);
    const next = read + 12 + view.getUint32(read);
    if (next > bytes.length) throw new Error('Incomplete PNG chunk');
    if (type === 'acTL') animated = true;
    if (type === 'IDAT' && !animated) return null;
    if (PNG_CHUNKS.has(type)) {
      bytes.copyWithin(written, read, next);
      written += next - read;
    }
    if (type === 'IEND') return animated ? bytes.subarray(0, written) : null;
    read = next;
  }
  throw new Error('Incomplete PNG');
}

// WebP also allows arbitrary private chunks inside an animation frame. Keep
// only its 16-byte frame header and the chunks holding pixels/transparency.
function cleanWebpFrame(bytes: Uint8Array, view: DataView, read: number, end: number): number {
  let written = read;
  while (read + 8 <= end) {
    const size = view.getUint32(read + 4, true);
    const next = read + 8 + size + (size % 2);
    if (next > end) throw new Error('Incomplete WebP frame chunk');
    if (WEBP_FRAME_CHUNKS.has(chunkType(bytes, read))) {
      bytes.copyWithin(written, read, next);
      written += next - read;
    }
    read = next;
  }
  if (read !== end) throw new Error('Incomplete WebP frame');
  return written;
}

function cleanWebp(bytes: Uint8Array, view: DataView): Uint8Array | null {
  if (chunkType(bytes, 12) !== 'VP8X' || !(bytes[20]! & 0x02)) return null;
  const end = view.getUint32(4, true) + 8;
  if (end > bytes.length) throw new Error('Incomplete WebP');
  let read = 12;
  let written = read;
  while (read + 8 <= end) {
    const type = chunkType(bytes, read);
    const size = view.getUint32(read + 4, true);
    const next = read + 8 + size + (size % 2);
    if (next > end) throw new Error('Incomplete WebP chunk');
    let keepUntil = next;
    if (type === 'VP8X') {
      if (size !== 10) throw new Error('Invalid WebP header');
      bytes[read + 8] &= 0x12; // Retain only alpha and animation flags.
    } else if (type === 'ANMF') {
      keepUntil = cleanWebpFrame(bytes, view, read + 8 + 16, read + 8 + size);
      view.setUint32(read + 4, keepUntil - read - 8, true);
    } else if (type !== 'ANIM') {
      read = next;
      continue;
    }
    bytes.copyWithin(written, read, keepUntil);
    written += keepUntil - read;
    read = next;
  }
  if (read !== end) throw new Error('Incomplete WebP');
  view.setUint32(4, written - 8, true);
  return bytes.subarray(0, written);
}

/**
 * Prepare an animated PNG or WebP for a skin. The input is a scratch buffer.
 * A still image returns null and goes through the usual canvas resize instead.
 */
export function cleanBackgroundAnimation(bytes: Uint8Array): Uint8Array | null {
  const mime = sniffImageMime(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mime === 'image/png') return cleanPng(bytes, view);
  if (mime === 'image/webp') return cleanWebp(bytes, view);
  return null;
}
