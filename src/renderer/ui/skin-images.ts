// Images the user picks for a skin (background, icons). Re-drawn on a canvas
// before they go into the skin: that shrinks big pictures to a sensible size
// and drops everything but the pixels (EXIF/GPS, camera, author tags), so a
// shared skin doesn't carry the photo's metadata. Animated backgrounds keep
// their frames, which a canvas export would flatten.

import { MAX_IMAGE_BYTES, sniffImageMime, type SkinImageKind } from '../../shared/skin-files';
import { cleanBackgroundAnimation } from '../core/skins/animated-image';
import { bytesToDataUrl, formatBytes, imageDataUrl } from '../core/skins/model';

const MAX_SIDE: Record<SkinImageKind, number> = { background: 2560, icon: 128, emote: 224 };

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('decode'));
    img.src = src;
  });
}

/** Canvas draws the default frame of an animated image, even while CSS would play it. */
export async function stillBackground(src: string): Promise<Blob | null> {
  const img = await load(src);
  const scale = Math.min(1, MAX_SIDE.background / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve));
}

export async function prepareSkinImage(
  dataUrl: string,
  kind: SkinImageKind,
): Promise<{ url: string } | { error: string }> {
  const limit = MAX_IMAGE_BYTES[kind];
  let animation: string | null = null;
  let img: HTMLImageElement;
  try {
    const start = dataUrl.indexOf(',') + 1;
    const head = atob(dataUrl.slice(start, start + 24));
    const mime = sniffImageMime(Uint8Array.from(head, (ch) => ch.charCodeAt(0)));
    if (!mime || !dataUrl.startsWith(`data:${mime};base64,`)) return { error: 'That image format isn’t supported.' };
    if (mime === 'image/gif') {
      animation = imageDataUrl(dataUrl, kind);
      if (!animation) return { error: `Choose a GIF of ${formatBytes(limit)} or smaller.` };
    } else if (kind === 'background' && (mime === 'image/png' || mime === 'image/webp')) {
      const raw = atob(dataUrl.slice(start));
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i);
      const frames = cleanBackgroundAnimation(bytes);
      if (frames) {
        if (frames.length > limit) return { error: `Choose an animation of ${formatBytes(limit)} or smaller.` };
        const result = bytesToDataUrl(frames, kind);
        if ('error' in result) return result;
        animation = result.url;
      }
    }
    if (animation) {
      await load(animation);
      return { url: animation };
    }
    img = await load(dataUrl);
  } catch {
    return { error: 'That image couldn’t be opened.' };
  }
  const w0 = img.naturalWidth;
  const h0 = img.naturalHeight;
  if (!w0 || !h0) return { error: 'That image is empty.' };
  const types = kind === 'background' ? ['image/webp', 'image/jpeg'] : ['image/png', 'image/webp'];
  for (let scale = Math.min(1, MAX_SIDE[kind] / Math.max(w0, h0)); scale > 0.05; scale *= 0.75) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w0 * scale));
    canvas.height = Math.max(1, Math.round(h0 * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const type of types) {
      for (const quality of [0.9, 0.75]) {
        const url = imageDataUrl(canvas.toDataURL(type, quality), kind);
        if (url) return { url };
      }
    }
  }
  return { error: `That image is too big even after shrinking it. The limit is ${formatBytes(limit)}.` };
}
