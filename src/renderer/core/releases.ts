// New-release check: reads GitHub's "latest release" for the DGGr repository,
// compares its version with the running app's, and pulls a short summary out of
// the release notes. Pure logic, unit-tested in test/releases.test.ts.
//
// The release notes are the version's section of CHANGELOG.md (release.yml).
// Each release starts that section with a short "### Summary" list, written for
// people using the app (docs/RELEASING.md). Older releases without one fall back
// to the "Added" and "Changed" headlines plus "Bug fixes".

export const RELEASES_REPO = 'Rod-Amaral/DGGr';
export const LATEST_RELEASE_API = `https://api.github.com/repos/${RELEASES_REPO}/releases/latest`;

/** Release tags: vMAJOR.MINOR.PATCH. Anything else is ignored. */
const TAG_RE = /^v(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/;
const MAX_ITEMS = 6;
const MAX_ITEM_CHARS = 160;

export interface LatestRelease {
  tag: string;
  version: string;
  /** The release page, built from the tag (never a URL taken from the response). */
  url: string;
  summary: string[];
}

export function parseVersion(v: string): [number, number, number] | null {
  const m = TAG_RE.exec(v.startsWith('v') ? v : `v${v}`);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** True if `candidate` is a later version than `current` (both "x.y.z" or "vx.y.z"). */
export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return false;
}

/** Markdown → plain text for one line: links keep their text, emphasis and code marks go. */
function plain(line: string): string {
  const text = line
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|`)/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > MAX_ITEM_CHARS ? `${text.slice(0, MAX_ITEM_CHARS - 1).trimEnd()}…` : text;
}

/** The top-level "- " items under a "### <title>" heading, up to the next heading. */
function section(lines: string[], title: string): string[] {
  const start = lines.findIndex((l) => l.trim().toLowerCase() === `### ${title}`.toLowerCase());
  if (start < 0) return [];
  const items: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,3} /.test(line)) break;
    if (/^[-*] /.test(line)) items.push(line.slice(2));
  }
  return items;
}

/** A few short lines saying what's new in a release. */
export function releaseSummary(body: string): string[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  let items = section(lines, 'Summary').map(plain);
  if (!items.length) {
    // Older releases: the bold headline of each Added, then Changed, item
    // ("**Skins**, on…" → "Skins"), and "Bug fixes" last if anything was fixed.
    const headline = (item: string) => plain(/^\*\*([^*]+)\*\*/.exec(item)?.[1]?.replace(/[:.]$/, '') ?? item);
    const fixed = section(lines, 'Fixed').length > 0;
    items = [...section(lines, 'Added'), ...section(lines, 'Changed')]
      .map(headline)
      .filter(Boolean)
      .slice(0, fixed ? MAX_ITEMS - 1 : MAX_ITEMS);
    if (fixed) items.push('Bug fixes');
  }
  return items.filter(Boolean).slice(0, MAX_ITEMS);
}

/** GitHub's release JSON → what the app shows, or null if it isn't a usable release. */
export function parseLatestRelease(json: unknown): LatestRelease | null {
  if (!json || typeof json !== 'object') return null;
  const r = json as Record<string, unknown>;
  if (r.draft === true || r.prerelease === true) return null;
  const tag = typeof r.tag_name === 'string' ? r.tag_name : '';
  if (!TAG_RE.test(tag)) return null;
  return {
    tag,
    version: tag.slice(1),
    url: `https://github.com/${RELEASES_REPO}/releases/tag/${tag}`,
    summary: releaseSummary(typeof r.body === 'string' ? r.body.slice(0, 50_000) : ''),
  };
}

/**
 * What to show for the latest release: the Settings banner while it's newer than
 * the running app, and the pop-up once per release (only for a release newer
 * than the last one the pop-up was shown for).
 */
export function updateDecision(
  latest: LatestRelease | null,
  currentVersion: string,
  notifiedTag: string,
): { banner: boolean; popup: boolean } {
  const banner = !!latest && isNewer(latest.version, currentVersion);
  const popup = banner && (!isReleaseTag(notifiedTag) || isNewer(latest!.version, notifiedTag));
  return { banner, popup };
}

export function isReleaseTag(v: unknown): v is string {
  return typeof v === 'string' && TAG_RE.test(v);
}
