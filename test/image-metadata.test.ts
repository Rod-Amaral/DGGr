// Images committed to the repo (app icon, Android icons, splash, …) must not
// carry metadata: EXIF (GPS, camera, dates), text tags (author, software,
// comments), timestamps, colour profiles or XMP. They ship inside the app and
// the installers. Strip them before committing (e.g. re-export, or `npm run icon`).

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const IMAGE = /\.(png|jpe?g|webp|gif|svg)$/i;

function trackedImages(): string[] {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
  return out.split('\0').filter((f) => IMAGE.test(f));
}

/** PNG chunks other than the ones needed to draw the image. */
function pngMetadata(b: Buffer): string[] {
  const allowed = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS']);
  const found: string[] = [];
  for (let i = 8; i + 8 <= b.length;) {
    const len = b.readUInt32BE(i);
    const type = b.toString('latin1', i + 4, i + 8);
    if (!allowed.has(type)) found.push(type);
    i += 12 + len;
  }
  return found;
}

/** JPEG segments that hold metadata: APP1 (EXIF/XMP), APP2 (ICC), APP13 (IPTC), COM. */
function jpegMetadata(b: Buffer): string[] {
  const names: Record<number, string> = { 0xe1: 'APP1', 0xe2: 'APP2', 0xed: 'APP13', 0xfe: 'COM' };
  const found: string[] = [];
  for (let i = 2; i + 4 <= b.length && b[i] === 0xff;) {
    const marker = b[i + 1]!;
    if (marker === 0xda) break; // image data follows
    if (names[marker]) found.push(names[marker]);
    i += 2 + b.readUInt16BE(i + 2);
  }
  return found;
}

/** WebP chunks with metadata. */
function webpMetadata(b: Buffer): string[] {
  const found: string[] = [];
  for (let i = 12; i + 8 <= b.length;) {
    const type = b.toString('latin1', i, i + 4);
    if (['EXIF', 'XMP ', 'ICCP'].includes(type)) found.push(type.trim());
    i += 8 + b.readUInt32LE(i + 4) + (b.readUInt32LE(i + 4) % 2);
  }
  return found;
}

function metadataOf(file: string): string[] {
  const b = readFileSync(join(root, file));
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return pngMetadata(b);
  if (b[0] === 0xff && b[1] === 0xd8) return jpegMetadata(b);
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return webpMetadata(b);
  if (b.toString('latin1', 0, 3) === 'GIF') return b.includes(Buffer.from([0x21, 0xfe])) ? ['comment'] : [];
  const text = b.toString('utf8');
  if (file.toLowerCase().endsWith('.svg')) {
    return [/<metadata[\s>]/i, /sodipodi:|inkscape:/i, /<!--/].filter((r) => r.test(text)).map((r) => r.source);
  }
  return [];
}

describe('committed images', () => {
  const images = trackedImages();

  it('are found (git ls-files)', () => {
    expect(images.length).toBeGreaterThan(0);
  });

  it('carry no metadata (EXIF, text tags, timestamps, colour profiles, XMP)', () => {
    const offenders = images.map((f) => ({ file: f, metadata: metadataOf(f) })).filter((x) => x.metadata.length > 0);
    expect(offenders).toEqual([]);
  });

  it('the checks catch metadata', () => {
    // A PNG with a tEXt chunk, and a JPEG with an EXIF (APP1) segment.
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from([0, 0, 0, 4]),
      Buffer.from('tEXtab\0c', 'latin1'),
      Buffer.from([0, 0, 0, 0]),
    ]);
    expect(pngMetadata(png)).toEqual(['tEXt']);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x04, 0x45, 0x78, 0xff, 0xda]);
    expect(jpegMetadata(jpeg)).toEqual(['APP1']);
  });
});
