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
