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

/** The host with this id, or the default one for anything else. */
export function uploadHost(id: unknown): UploadHost {
  return UPLOAD_HOSTS.find((h) => h.id === id) ?? UPLOAD_HOSTS.find((h) => h.id === DEFAULT_UPLOAD_HOST)!;
}
