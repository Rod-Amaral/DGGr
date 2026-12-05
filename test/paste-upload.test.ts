import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPastedFiles, clearPastedFiles, uniqueNames, writePastedFiles } from '../src/main/paste-upload';
import { parseWindowSettings } from '../src/main/window-settings';
import { loadPrefs } from '../src/android/prefs';
import {
  bytesToBase64,
  isPasteUploadType,
  PASTE_UPLOAD_MAX_BYTES,
  PASTE_UPLOAD_MAX_FILES,
  pasteFileName,
} from '../src/shared/uploads';

const bytes = (n = 4) => new Uint8Array(n).fill(1);

describe('which pasted files are uploaded', () => {
  it('takes images and videos only', () => {
    for (const type of [
      'image/png',
      'image/jpeg',
      'image/gif',
      'image/webp',
      'video/mp4',
      'video/webm',
      'video/quicktime',
    ]) {
      expect(isPasteUploadType(type)).toBe(true);
    }
    for (const type of ['', 'text/plain', 'application/pdf', 'audio/mpeg', 'image/', 'image/png; x', 'image/../../x']) {
      expect(isPasteUploadType(type)).toBe(false);
    }
  });
});

describe('pasted file names', () => {
  it('keeps a plain name and its extension', () => {
    expect(pasteFileName('cat.png', 'image/png', 0)).toBe('cat.png');
    expect(pasteFileName('my clip (1).mp4', 'video/mp4', 0)).toBe('my_clip_1_.mp4');
  });

  it('never makes a path or a hidden file', () => {
    expect(pasteFileName('../../evil.png', 'image/png', 0)).toBe('evil.png');
    expect(pasteFileName('C:/Windows/x.png', 'image/png', 0)).toBe('C_Windows_x.png');
    expect(pasteFileName('.png', 'image/png', 0)).toBe('pasted-1.png');
  });

  it('names a file without a usable name from its type', () => {
    expect(pasteFileName('', 'image/png', 0)).toBe('pasted-1.png');
    expect(pasteFileName('image', 'image/jpeg', 2)).toBe('pasted-3.jpg');
    expect(pasteFileName('', 'video/quicktime', 0)).toBe('pasted-1.mov');
  });

  it('makes names unique within one paste', () => {
    expect(uniqueNames(['image.png', 'image.png', 'IMAGE.png', 'a'])).toEqual([
      'image.png',
      'image-2.png',
      'IMAGE-3.png',
      'a',
    ]);
  });
});

describe('checking a paste in the main process', () => {
  it('accepts images and videos with safe names', () => {
    const files = checkPastedFiles([
      { name: 'image.png', type: 'image/png', data: bytes() },
      { name: '', type: 'video/mp4', data: bytes() },
    ]);
    expect(files?.map((f) => f.name)).toEqual(['image.png', 'pasted-2.mp4']);
  });

  it('refuses anything else, empty files and too much at once', () => {
    expect(checkPastedFiles([])).toBeNull();
    expect(checkPastedFiles('x')).toBeNull();
    expect(checkPastedFiles([{ name: 'a.txt', type: 'text/plain', data: bytes() }])).toBeNull();
    expect(checkPastedFiles([{ name: 'a.png', type: 'image/png', data: new Uint8Array() }])).toBeNull();
    expect(checkPastedFiles([{ name: 'a.png', type: 'image/png', data: 'not bytes' }])).toBeNull();
    const many = Array.from({ length: PASTE_UPLOAD_MAX_FILES + 1 }, () => ({
      name: 'a.png',
      type: 'image/png',
      data: bytes(),
    }));
    expect(checkPastedFiles(many)).toBeNull();
    const big = { name: 'a.mp4', type: 'video/mp4', data: { byteLength: PASTE_UPLOAD_MAX_BYTES + 1 } };
    Object.setPrototypeOf(big.data, Uint8Array.prototype);
    expect(checkPastedFiles([big])).toBeNull();
  });
});

describe('temporary copies for the upload window', () => {
  it('writes the files to their own folder and deletes them when released', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dggr-paste-test-'));
    try {
      const copies = writePastedFiles(root, [
        { name: 'image.png', type: 'image/png', data: bytes(3) },
        { name: 'image.png', type: 'image/png', data: bytes(5) },
      ]);
      expect(copies.paths.map((p) => path.basename(p))).toEqual(['image.png', 'image-2.png']);
      expect(copies.paths.every((p) => path.dirname(path.dirname(p)) === root)).toBe(true);
      expect(fs.readFileSync(copies.paths[1]).length).toBe(5);
      copies.release();
      for (let i = 0; i < 50 && fs.existsSync(copies.paths[0]); i++) await new Promise((r) => setTimeout(r, 20));
      expect(fs.existsSync(path.dirname(copies.paths[0]))).toBe(false);
    } finally {
      clearPastedFiles(root);
    }
    expect(fs.existsSync(root)).toBe(false);
  });
});

describe('the "Upload pasted images and videos" preference', () => {
  it('is off by default and is kept when saved', () => {
    expect(parseWindowSettings('{}').pasteUpload).toBe(false);
    expect(parseWindowSettings('{"pasteUpload":true}').pasteUpload).toBe(true);
    expect(parseWindowSettings('{"pasteUpload":"yes"}').pasteUpload).toBe(false);
  });
});

describe('Android: pasted files over the native bridge', () => {
  it('turns bytes into base64, also past one chunk', () => {
    expect(bytesToBase64(new Uint8Array([104, 105]))).toBe('aGk=');
    const big = new Uint8Array(0x8000 * 2 + 5).map((_, i) => i % 251);
    expect(bytesToBase64(big)).toBe(Buffer.from(big).toString('base64'));
  });

  it('keeps "Upload pasted images and videos" (off by default)', () => {
    const store = (value: unknown) => ({ getItem: () => JSON.stringify(value), setItem: () => {} });
    expect(loadPrefs(store({})).pasteUpload).toBe(false);
    expect(loadPrefs(store({ pasteUpload: true })).pasteUpload).toBe(true);
    expect(loadPrefs(store({ pasteUpload: 1 })).pasteUpload).toBe(false);
  });
});
