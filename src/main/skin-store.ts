// The user's skins on the desktop: one JSON file per skin in <userData>/skins,
// plus the file dialogs for exporting, importing and picking images. Skin
// contents are validated in the renderer (core/skins/model.ts); this side
// only accepts safe ids, sane sizes and files that at least claim to be skins.

import { dialog, type BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { SkinFilePick, SkinImagePick } from '../shared/ipc';
import {
  MAX_IMAGE_BYTES,
  MAX_SKIN_FILE_BYTES,
  MAX_SKINS,
  SKIN_ID_RE,
  skinFileName,
  sniffImageMime,
  type SkinImageKind,
} from '../shared/skin-files';

function looksLikeSkin(json: string): boolean {
  if (Buffer.byteLength(json, 'utf8') > MAX_SKIN_FILE_BYTES) return false;
  try {
    const o: unknown = JSON.parse(json);
    return !!o && typeof o === 'object' && (o as { format?: unknown }).format === 'dggr-skin';
  } catch {
    return false;
  }
}

export class SkinStore {
  constructor(private readonly dir: string) {}

  private file(id: string): string {
    return path.join(this.dir, `${id}.json`);
  }

  list(): string[] {
    let names: string[];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return [];
    }
    const out: string[] = [];
    for (const name of names) {
      if (out.length >= MAX_SKINS) break;
      const id = name.endsWith('.json') ? name.slice(0, -5) : '';
      if (!SKIN_ID_RE.test(id)) continue;
      try {
        const file = this.file(id);
        if (fs.statSync(file).size > MAX_SKIN_FILE_BYTES) continue;
        const text = fs.readFileSync(file, 'utf8');
        if (looksLikeSkin(text)) out.push(text);
      } catch {
        /* unreadable: skip */
      }
    }
    return out;
  }

  /** Writes at once and atomically (a user's change, AGENTS.md rule 12). */
  save(id: unknown, json: unknown): boolean {
    if (typeof id !== 'string' || !SKIN_ID_RE.test(id) || typeof json !== 'string' || !looksLikeSkin(json)) {
      return false;
    }
    try {
      const exists = fs.existsSync(this.file(id));
      if (!exists && this.list().length >= MAX_SKINS) return false;
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(`${this.file(id)}.tmp`, json);
      fs.renameSync(`${this.file(id)}.tmp`, this.file(id));
      return true;
    } catch (err) {
      console.error('Failed to save skin:', err);
      return false;
    }
  }

  remove(id: unknown): boolean {
    if (typeof id !== 'string' || !SKIN_ID_RE.test(id)) return false;
    try {
      fs.rmSync(this.file(id), { force: true });
      return true;
    } catch (err) {
      console.error('Failed to delete skin:', err);
      return false;
    }
  }
}

export async function exportSkinFile(win: BrowserWindow, fileName: unknown, json: unknown): Promise<boolean> {
  if (typeof fileName !== 'string' || typeof json !== 'string' || !looksLikeSkin(json)) return false;
  const result = await dialog.showSaveDialog(win, {
    title: 'Export skin',
    defaultPath: skinFileName(fileName.replace(/\.dggr-skin\.json$/i, '')),
    filters: [{ name: 'DGGr skin', extensions: ['json'] }],
  });
  if (result.canceled || !result.filePath) return false;
  try {
    fs.writeFileSync(result.filePath, json);
    return true;
  } catch (err) {
    console.error('Failed to export skin:', err);
    return false;
  }
}

export async function importSkinFile(win: BrowserWindow): Promise<SkinFilePick> {
  const result = await dialog.showOpenDialog(win, {
    title: 'Import skin',
    properties: ['openFile'],
    filters: [
      { name: 'DGGr skin', extensions: ['json'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  const file = result.filePaths[0];
  if (result.canceled || !file) return { cancelled: true };
  try {
    if (fs.statSync(file).size > MAX_SKIN_FILE_BYTES) return { error: 'That file is too big to be a skin.' };
    return { text: fs.readFileSync(file, 'utf8') };
  } catch {
    return { error: 'Couldn’t read that file.' };
  }
}

export async function pickSkinImage(win: BrowserWindow, kind: unknown): Promise<SkinImagePick> {
  if (kind !== 'background' && kind !== 'icon' && kind !== 'emote') return { cancelled: true };
  const limit = MAX_IMAGE_BYTES[kind as SkinImageKind];
  const result = await dialog.showOpenDialog(win, {
    title: 'Choose an image',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'apng', 'jpg', 'jpeg', 'webp', 'gif'] }],
  });
  const file = result.filePaths[0];
  if (result.canceled || !file) return { cancelled: true };
  try {
    // Read a little more than allowed, to tell "too big" without reading a huge file.
    if (fs.statSync(file).size > Math.max(limit, 20 * 1024 * 1024)) return { error: 'That image is too big.' };
    const bytes = fs.readFileSync(file);
    const mime = sniffImageMime(bytes);
    if (!mime) return { error: 'That file isn’t a PNG, JPEG, WebP or GIF image.' };
    // Larger images are shrunk by the renderer (which also drops their metadata), within reason.
    return { dataUrl: `data:${mime};base64,${bytes.toString('base64')}`, name: path.basename(file) };
  } catch {
    return { error: 'Couldn’t read that image.' };
  }
}
