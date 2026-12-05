// File hosts for the upload button. The app opens the chosen site in its own
// window and pastes the link the site returns into the chat input. App-only
// preference (never synced to destiny.gg).

export type UploadHostId = 'femboy' | 'imgur' | 'litterbox';

export interface UploadHost {
  id: UploadHostId;
  /** Shown in Settings and the File menu. */
  label: string;
  /** Page the upload window opens. */
  url: string;
}

export const UPLOAD_HOSTS: readonly UploadHost[] = [
  { id: 'femboy', label: 'Femboy (femboy.beauty)', url: 'https://femboy.beauty/' },
  { id: 'imgur', label: 'Imgur', url: 'https://imgur.com/upload' },
  { id: 'litterbox', label: 'Litterbox (catbox.moe, temporary)', url: 'https://litterbox.catbox.moe/' },
];

export const DEFAULT_UPLOAD_HOST: UploadHostId = 'femboy';

/** How long Litterbox keeps an upload (its own choices; the site's default is 1h). */
export const LITTERBOX_EXPIRIES = [
  { id: '1h', label: '1 hour' },
  { id: '12h', label: '12 hours' },
  { id: '24h', label: '1 day' },
  { id: '72h', label: '3 days' },
] as const;

export type LitterboxExpiry = (typeof LITTERBOX_EXPIRIES)[number]['id'];

export const DEFAULT_LITTERBOX_EXPIRY: LitterboxExpiry = '1h';

/** The expiry with this id, or the default for anything else. */
export function litterboxExpiry(id: unknown): LitterboxExpiry {
  return LITTERBOX_EXPIRIES.find((e) => e.id === id)?.id ?? DEFAULT_LITTERBOX_EXPIRY;
}

/** The host with this id, or the default one for anything else. */
export function uploadHost(id: unknown): UploadHost {
  return UPLOAD_HOSTS.find((h) => h.id === id) ?? UPLOAD_HOSTS.find((h) => h.id === DEFAULT_UPLOAD_HOST)!;
}

// ---------------------------------------------------------------------------
// "Upload pasted images and videos" (app-only preference, desktop)
// ---------------------------------------------------------------------------
// With it on, pasting an image or video into the message box sends it to the
// chosen upload site, through the same upload window as the upload button, and
// the link goes into the message. Anything else (text, other files) pastes as usual.

/** At most this many files from one paste. */
export const PASTE_UPLOAD_MAX_FILES = 10;
/** At most this much from one paste, in bytes (the files are handed over in memory). */
export const PASTE_UPLOAD_MAX_BYTES = 200 * 1024 * 1024;

/** Android sends pasted files to its upload code in memory (base64): at most this much per file. */
export const PASTE_UPLOAD_MAX_BYTES_ANDROID = 25 * 1024 * 1024;

/** Bytes as base64, in chunks (a whole video at once would overflow the call stack). */
export function bytesToBase64(data: Uint8Array): string {
  let text = '';
  for (let i = 0; i < data.length; i += 0x8000) text += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(text);
}

/** A file pasted into the message box, on its way to the upload window. */
export interface PastedFile {
  name: string;
  type: string;
  data: Uint8Array;
}

/** Whether a pasted file of this type is uploaded: images and videos only. */
export function isPasteUploadType(type: string): boolean {
  return /^(image|video)\/[a-z0-9][a-z0-9.+-]{0,60}$/i.test(type);
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/svg+xml': 'svg',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi',
};

/**
 * A safe file name for a pasted file: its own name with only letters, digits,
 * "-", "_" and "." kept, else `pasted-<n>.<ext>` from its type (a screenshot
 * from the clipboard is usually called image.png). Never a path.
 */
export function pasteFileName(name: string, type: string, index: number): string {
  const ext = (EXTENSIONS[type.toLowerCase()] ?? type.split('/')[1] ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const clean = name
    .replace(/[^\w.-]+/g, '_')
    .replace(/^[._]+/, '')
    .slice(-80);
  if (/\.[A-Za-z0-9]{1,10}$/.test(clean) && clean !== `.${ext}`) return clean;
  return `pasted-${index + 1}${ext ? `.${ext}` : ''}`;
}
