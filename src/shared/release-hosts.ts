/** The native updater constructs the repository download URL, then follows redirects only to GitHub's asset CDN. */
export const RELEASE_DOWNLOAD_HOST = 'github.com';
export const RELEASE_CDN_HOSTS = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
