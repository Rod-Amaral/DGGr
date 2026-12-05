// "Upload pasted images and videos": the chat window sends the pasted files'
// bytes; DGGr writes them to a private temporary folder (the upload site's page
// can only be handed files on disk) and the upload window gives them to the
// site's own file input. The copies are deleted when the upload window closes,
// and any left over from a crash are deleted at the next start.

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  isPasteUploadType,
  PASTE_UPLOAD_MAX_BYTES,
  PASTE_UPLOAD_MAX_FILES,
  pasteFileName,
  type PastedFile,
} from '../shared/uploads';

/** The pasted files from the chat window, checked again here; null if none qualify or the paste is too big. */
export function checkPastedFiles(value: unknown): PastedFile[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > PASTE_UPLOAD_MAX_FILES) return null;
  const files: PastedFile[] = [];
  let total = 0;
  for (const item of value) {
    if (!item || typeof item !== 'object') return null;
    const { name, type, data } = item as Record<string, unknown>;
    if (typeof name !== 'string' || typeof type !== 'string' || !(data instanceof Uint8Array)) return null;
    if (!isPasteUploadType(type) || data.byteLength === 0) return null;
    total += data.byteLength;
    if (total > PASTE_UPLOAD_MAX_BYTES) return null;
    files.push({ name: pasteFileName(name, type, files.length), type, data });
  }
  return files;
}

/** Names unique within one paste (two screenshots can both be called image.png). */
export function uniqueNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.map((name) => {
    let candidate = name;
    for (let n = 2; seen.has(candidate.toLowerCase()); n++) {
      const dot = name.lastIndexOf('.');
      candidate = dot > 0 ? `${name.slice(0, dot)}-${n}${name.slice(dot)}` : `${name}-${n}`;
    }
    seen.add(candidate.toLowerCase());
    return candidate;
  });
}

export interface PastedCopies {
  paths: string[];
  /** Deletes the copies (once the upload window is done with them). */
  release(): void;
}

/** Writes the files to a new folder inside `root`; the folder is only readable by the user (0700). */
export function writePastedFiles(root: string, files: PastedFile[]): PastedCopies {
  const dir = path.join(root, randomUUID());
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const release = () => fs.rm(dir, { recursive: true, force: true }, () => {});
  try {
    const names = uniqueNames(files.map((f) => f.name));
    const paths = files.map((file, i) => {
      const target = path.join(dir, names[i]);
      fs.writeFileSync(target, file.data, { mode: 0o600 });
      return target;
    });
    return { paths, release };
  } catch (err) {
    release();
    throw err;
  }
}

/** Deletes copies left behind by a DGGr that crashed or was closed during an upload. */
export function clearPastedFiles(root: string): void {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch {
    /* in use or gone: nothing to do */
  }
}
