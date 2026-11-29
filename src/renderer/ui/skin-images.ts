// Images the user picks for a skin (background, icons). Re-drawn on a canvas
// before they go into the skin: that shrinks big pictures to a sensible size
// and drops everything but the pixels (EXIF/GPS, camera, author tags), so a
// shared skin doesn't carry the photo's metadata. GIFs are kept as they are,
// so they stay animated.

import { MAX_IMAGE_BYTES, type SkinImageKind } from '../../shared/skin-files';
import { formatBytes, imageDataUrl } from '../core/skins/model';

const MAX_SIDE: Record<SkinImageKind, number> = { background: 2560, icon: 128, emote: 224 };

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('decode'));
    img.src = src;
  });
}

export async function prepareSkinImage(
  dataUrl: string,
  kind: SkinImageKind,
): Promise<{ url: string } | { error: string }> {
  const limit = MAX_IMAGE_BYTES[kind];
  if (dataUrl.startsWith('data:image/gif;')) {
    const ok = imageDataUrl(dataUrl, kind);
    return ok
      ? { url: ok }
      : { error: `GIFs can't be shrunk without losing their animation. Pick one under ${formatBytes(limit)}.` };
  }
  let img: HTMLImageElement;
  try {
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
