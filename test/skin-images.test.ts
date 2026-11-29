import { crc32 } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanBackgroundAnimation } from '../src/renderer/core/skins/animated-image';
import { imageDataUrl } from '../src/renderer/core/skins/model';
import { prepareSkinImage, stillBackground } from '../src/renderer/ui/skin-images';
import { MAX_IMAGE_BYTES } from '../src/shared/skin-files';
import frames from './fixtures/animated-backgrounds.json';

// The fixtures contain two solid-colour frames (red then blue) with a 250 ms delay.
const stillPng =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC';
const stillWebp = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
const bytesOf = (url: string) => Buffer.from(url.split(',')[1]!, 'base64');

function canvasAndImage() {
  const poster = new Blob(['poster']);
  const drawImage = vi.fn();
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage }),
    toDataURL: () => stillWebp,
    toBlob: (done: (blob: Blob) => void) => done(poster),
  };
  vi.stubGlobal('document', { createElement: () => canvas });
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 5120;
      naturalHeight = 2560;
      onload = () => {};
      set src(_src: string) {
        this.onload();
      }
    },
  );
  return { drawImage, canvas, poster };
}

function pngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length);
  chunk.write(type, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

describe('picking a skin background', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(Object.entries(frames))('keeps both %s frames, their timing and loop count', async (_format, url) => {
    const { drawImage } = canvasAndImage();
    expect(await prepareSkinImage(url, 'background')).toEqual({ url });
    expect(drawImage).not.toHaveBeenCalled();
  });

  it.each([stillPng, stillWebp])('still resizes photos and removes their metadata on canvas', async (url) => {
    const { drawImage, canvas } = canvasAndImage();
    expect(await prepareSkinImage(url, 'background')).toEqual({ url: stillWebp });
    expect(drawImage).toHaveBeenCalledOnce();
    expect([canvas.width, canvas.height]).toEqual([2560, 1280]);
  });

  it('removes PNG text without losing animation chunks', () => {
    const original = bytesOf(frames.png);
    const comment = pngChunk('tEXt', Buffer.from('Author\0example'));
    const idat = original.indexOf('IDAT') - 4;
    const tagged = Buffer.concat([original.subarray(0, idat), comment, original.subarray(idat)]);
    expect(Buffer.from(cleanBackgroundAnimation(tagged)!)).toEqual(original);
  });

  it('imports the APNG MIME alias using the portable PNG type and checks the signature', () => {
    expect(imageDataUrl(frames.png.replace('image/png', 'image/apng'), 'background')).toBe(frames.png);
    expect(imageDataUrl(frames.webp.replace('image/webp', 'image/apng'), 'background')).toBeNull();
  });

  it('removes WebP EXIF and repairs the RIFF length and feature flags', () => {
    const original = bytesOf(frames.webp);
    const exif = Buffer.from('EXIF\x05\0\0\0abcde\0', 'latin1');
    const tagged = Buffer.concat([original, exif]);
    tagged.writeUInt32LE(tagged.length - 8, 4);
    tagged[20] |= 0x08;
    expect(Buffer.from(cleanBackgroundAnimation(tagged)!)).toEqual(original);
  });

  it('also drops private chunks inside a WebP animation frame', () => {
    const original = bytesOf(frames.webp);
    const firstFrame = original.indexOf('ANMF');
    const frameSize = original.readUInt32LE(firstFrame + 4);
    const insert = firstFrame + 8 + frameSize;
    const privateChunk = Buffer.from('test\x06\0\0\0author', 'latin1');
    const tagged = Buffer.concat([original.subarray(0, insert), privateChunk, original.subarray(insert)]);
    tagged.writeUInt32LE(tagged.length - 8, 4);
    tagged.writeUInt32LE(frameSize + privateChunk.length, firstFrame + 4);
    expect(Buffer.from(cleanBackgroundAnimation(tagged)!)).toEqual(original);
  });

  it('rejects unsupported URLs, mismatched types, incomplete chunks and oversized animations', async () => {
    const png = bytesOf(frames.png);
    const extra = pngChunk('fdAT', Buffer.alloc(MAX_IMAGE_BYTES.background));
    const large = Buffer.concat([png.subarray(0, -12), extra, png.subarray(-12)]);
    for (const url of [
      'https://example.com/a.png',
      frames.webp.replace('image/webp', 'image/png'),
      'data:image/png;base64,' + png.subarray(0, -25).toString('base64'),
      'data:image/png;base64,' + large.toString('base64'),
    ]) {
      expect(await prepareSkinImage(url, 'background')).toHaveProperty('error');
    }
  });

  it('draws a single stationary frame for reduced motion', async () => {
    const { drawImage, poster } = canvasAndImage();
    expect(await stillBackground(frames.webp)).toBe(poster);
    expect(drawImage).toHaveBeenCalledOnce();
  });
});
