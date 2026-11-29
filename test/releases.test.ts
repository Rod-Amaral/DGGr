import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPrefs } from '../src/android/prefs';
import {
  isNewer,
  isReleaseTag,
  LATEST_RELEASE_API,
  parseLatestRelease,
  parseVersion,
  releaseSummary,
  updateDecision,
  type LatestRelease,
} from '../src/renderer/core/releases';

const root = join(__dirname, '..');
const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');

/** A version's section of CHANGELOG.md, the way release.yml turns it into release notes. */
function notesFor(version: string): string {
  const head = `## [${version}]`;
  const lines = changelog.split('\n');
  const out: string[] = [];
  let inside = false;
  for (const line of lines) {
    if (line.startsWith(head)) {
      inside = true;
      continue;
    }
    if (/^## \[/.test(line)) inside = false;
    if (inside) out.push(line);
  }
  return out.join('\n');
}

const released = [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((m) => m[1]!);

const release = (tag: string, body = '### Summary\n- New things'): LatestRelease =>
  parseLatestRelease({ tag_name: tag, body })!;

// ---------------------------------------------------------------------------

describe('parseVersion / isReleaseTag', () => {
  it.each([
    ['v1.2.3', [1, 2, 3]],
    ['1.2.3', [1, 2, 3]],
    ['v0.0.0', [0, 0, 0]],
    ['v10.20.30', [10, 20, 30]],
    ['v03.1.0', [3, 1, 0]],
  ])('%s → %j', (v, expected) => {
    expect(parseVersion(v)).toEqual(expected);
  });

  it.each([
    '',
    'v',
    'latest',
    'v1.2',
    'v1.2.3.4',
    'v1.2.-3',
    ' v1.2.3',
    'v1.2.3 ',
    'v1.2.3-beta',
    'V1.2.3',
    'v12345.0.0',
    'vx.y.z',
  ])('rejects %j', (v) => {
    expect(parseVersion(v)).toBeNull();
    expect(isReleaseTag(v)).toBe(false);
  });

  it('release tags need the leading v', () => {
    expect(isReleaseTag('v3.1.2')).toBe(true);
    expect(isReleaseTag('3.1.2')).toBe(false);
    expect(isReleaseTag(312)).toBe(false);
    expect(isReleaseTag(null)).toBe(false);
  });
});

describe('isNewer', () => {
  it.each([
    ['v3.1.3', '3.1.2', true],
    ['v3.2.0', '3.1.9', true],
    ['v4.0.0', '3.99.99', true],
    ['v3.10.0', '3.9.0', true], // numbers, not text: 10 > 9
    ['v3.1.10', '3.1.9', true],
    ['v3.1.2', '3.1.2', false],
    ['v3.1.1', '3.1.2', false],
    ['v2.99.99', '3.0.0', false],
    ['v3.0.9', '3.1.0', false],
    ['3.1.3', 'v3.1.2', true], // either side may carry the v
    ['v3.2.0-beta', '3.1.2', false], // pre-release tags never count
    ['v3.2.0', 'dev', false], // unknown running version: never nag
    ['garbage', '3.1.2', false],
  ])('%s newer than %s: %s', (candidate, current, expected) => {
    expect(isNewer(candidate, current)).toBe(expected);
  });

  it('is a strict order: for any two versions exactly one of <, =, > holds', () => {
    const versions = ['0.0.1', '0.1.0', '1.0.0', '1.0.10', '1.0.9', '1.10.0', '2.0.0', '3.1.2', '3.1.12', '10.0.0'];
    for (const a of versions) {
      for (const b of versions) {
        const relations = [isNewer(a, b), isNewer(b, a), a === b].filter(Boolean);
        expect(relations, `${a} vs ${b}`).toHaveLength(1);
      }
    }
  });

  it('every CHANGELOG version is newer than the one listed after it', () => {
    expect(released.length).toBeGreaterThan(5);
    for (let i = 0; i + 1 < released.length; i += 1) {
      expect(isNewer(released[i]!, released[i + 1]!), `${released[i]} > ${released[i + 1]}`).toBe(true);
    }
  });

  it('the app is at the newest CHANGELOG version', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
    expect(released[0]).toBe(pkg.version);
  });
});

describe('releaseSummary', () => {
  it('reads the "### Summary" list as plain text', () => {
    const body = [
      '### Summary',
      '',
      '- **Update notices:** DGGr tells you when a [new version](https://example.com) is out.',
      '- Bug fixes',
      '  - nested detail is left out',
      '',
      '### Added',
      '',
      '- **Something else**',
    ].join('\n');
    expect(releaseSummary(body)).toEqual(['Update notices: DGGr tells you when a new version is out.', 'Bug fixes']);
  });

  it('accepts * bullets, Windows line endings and any heading case', () => {
    expect(releaseSummary('### SUMMARY\r\n\r\n* One\r\n* Two\r\n')).toEqual(['One', 'Two']);
  });

  it('stops at the next heading of any level', () => {
    expect(releaseSummary('### Summary\n- A\n## [1.0.0]\n- B')).toEqual(['A']);
    expect(releaseSummary('### Summary\n- A\n# Title\n- B')).toEqual(['A']);
    expect(releaseSummary('### Summary\n- A\n### Fixed\n- B')).toEqual(['A']);
  });

  it('a summary anywhere in the notes is used, not only at the top', () => {
    expect(releaseSummary('### Added\n- **X**\n\n### Summary\n- Y')).toEqual(['Y']);
  });

  it('removes markdown: bold, italics, code, links, underscores', () => {
    expect(releaseSummary('### Summary\n- **Bold** *it* `code` _u_ __uu__ [link](https://x.y) [a](b) end')).toEqual([
      'Bold it code u uu link a end',
    ]);
  });

  it('keeps HTML-looking text as literal text (it is only ever shown as text)', () => {
    expect(releaseSummary('### Summary\n- <img src=x onerror=alert(1)> <b>hi</b>')).toEqual([
      '<img src=x onerror=alert(1)> <b>hi</b>',
    ]);
  });

  it('drops control characters and squeezes spaces', () => {
    const control = String.fromCharCode(0, 7, 27);
    expect(releaseSummary(`### Summary\n- a${control}b\t\t  c`)).toEqual(['ab c']);
  });

  it('keeps other languages and emoji', () => {
    expect(releaseSummary('### Summary\n- 重音テト skin 🥖')).toEqual(['重音テト skin 🥖']);
  });

  it('keeps it short: at most 6 lines of at most 160 characters', () => {
    const many = ['### Summary', ...Array.from({ length: 20 }, (_, i) => `- item ${i} ${'x'.repeat(400)}`)].join('\n');
    const items = releaseSummary(many);
    expect(items).toHaveLength(6);
    expect(items.every((i) => i.length <= 160 && i.endsWith('…'))).toBe(true);
  });

  it('skips empty bullets', () => {
    expect(releaseSummary('### Summary\n- \n- A\n- **  **')).toEqual(['A']);
  });

  it('only fixes: just "Bug fixes"', () => {
    expect(releaseSummary('### Fixed\n\n- **Android:** something small.\n- Another.')).toEqual(['Bug fixes']);
  });

  it('no Summary, Added, Changed or Fixed: nothing (the pop-up then shows no list)', () => {
    expect(releaseSummary('')).toEqual([]);
    expect(releaseSummary('Just some text.\n\n### Removed\n- Something')).toEqual([]);
  });

  it('an empty Summary falls back to Added and Fixed', () => {
    expect(releaseSummary('### Summary\n\n### Added\n- **New thing:** x\n\n### Fixed\n- y')).toEqual([
      'New thing',
      'Bug fixes',
    ]);
  });

  it('older releases: the Added headlines plus "Bug fixes" (3.1.2 from the real CHANGELOG)', () => {
    expect(releaseSummary(notesFor('3.1.2'))).toEqual([
      'More built-in skins',
      'Show emotes as text',
      'Skins in the user list',
      'Kasane Teto',
      'Names',
      'Bug fixes',
    ]);
  });

  it('every released version in CHANGELOG.md gives a summary', () => {
    for (const v of released) {
      const items = releaseSummary(notesFor(v));
      expect(items.length, v).toBeGreaterThan(0);
      expect(items.length, v).toBeLessThanOrEqual(6);
      for (const item of items) expect(item, v).not.toMatch(/\*\*|\[|\]\(|`/);
    }
  });

  it('a release with only changes lists their headlines (2.4.0: the new icon)', () => {
    expect(releaseSummary(notesFor('2.4.0'))).toEqual(['New app icon']);
  });

  it('with fixes, "Bug fixes" is always the last line, even when the list is full', () => {
    const body = [
      '### Added',
      ...Array.from({ length: 9 }, (_, i) => `- **Feature ${i}:** x`),
      '### Fixed',
      '- y',
    ].join('\n');
    const items = releaseSummary(body);
    expect(items).toHaveLength(6);
    expect(items.at(-1)).toBe('Bug fixes');
  });

  it('a release that only fixed things says just "Bug fixes" (3.1.1)', () => {
    expect(releaseSummary(notesFor('3.1.1'))).toEqual(['Bug fixes']);
  });
});

describe('parseLatestRelease', () => {
  it('builds the link from the tag, never from the response', () => {
    const r = parseLatestRelease({ tag_name: 'v3.2.0', html_url: 'https://evil.example/', body: '### Summary\n- New' });
    expect(r).toEqual({
      tag: 'v3.2.0',
      version: '3.2.0',
      url: 'https://github.com/Rod-Amaral/DGGr/releases/tag/v3.2.0',
      summary: ['New'],
    });
  });

  it('ignores drafts, pre-releases and odd tags', () => {
    expect(parseLatestRelease({ tag_name: 'v3.2.0', draft: true })).toBeNull();
    expect(parseLatestRelease({ tag_name: 'v3.2.0', prerelease: true })).toBeNull();
    for (const tag of ['"><img>', '../../x', 'v3.2', '3.2.0', '', 320, null, undefined]) {
      expect(parseLatestRelease({ tag_name: tag }), String(tag)).toBeNull();
    }
  });

  it('ignores responses that aren’t a release object', () => {
    for (const json of ['nope', 42, null, undefined, [], true, { message: 'API rate limit exceeded' }]) {
      expect(parseLatestRelease(json), JSON.stringify(json)).toBeNull();
    }
  });

  it('a missing or odd body gives an empty summary', () => {
    expect(parseLatestRelease({ tag_name: 'v9.0.0' })!.summary).toEqual([]);
    expect(parseLatestRelease({ tag_name: 'v9.0.0', body: 123 })!.summary).toEqual([]);
    expect(parseLatestRelease({ tag_name: 'v9.0.0', body: null })!.summary).toEqual([]);
  });

  it('only reads the start of a huge body', () => {
    const body = `${'x\n'.repeat(30_000)}### Summary\n- too far down`;
    expect(parseLatestRelease({ tag_name: 'v9.0.0', body })!.summary).toEqual([]);
  });

  it('asks the DGGr repository on GitHub', () => {
    expect(LATEST_RELEASE_API).toBe('https://api.github.com/repos/Rod-Amaral/DGGr/releases/latest');
  });
});

describe('updateDecision: banner and pop-up', () => {
  it.each([
    // latest,  running, notified, banner, popup
    [null, '3.1.2', '', false, false],
    ['v3.1.2', '3.1.2', '', false, false], // up to date
    ['v3.1.1', '3.1.2', '', false, false], // older on GitHub (running a newer build)
    ['v3.2.0', '3.1.2', '', true, true], // new, never told
    ['v3.2.0', '3.1.2', 'v3.2.0', true, false], // told already: banner only
    ['v3.3.0', '3.1.2', 'v3.2.0', true, true], // another new one since: tell again
    ['v3.2.0', '3.1.2', 'v3.3.0', true, false], // told about a later one (it was pulled): no pop-up
    ['v3.2.0', '3.1.2', 'garbage', true, true], // unknown marker counts as never told
    ['v3.2.0', 'dev', '', false, false], // unknown running version: never nag
  ])('latest %s, running %s, told %j → banner %s, pop-up %s', (tag, running, notified, banner, popup) => {
    expect(updateDecision(tag ? release(tag) : null, running, notified)).toEqual({ banner, popup });
  });

  it('the pop-up shows exactly once per new release over many checks', () => {
    let notified = '';
    let popups = 0;
    for (let check = 0; check < 10; check += 1) {
      const d = updateDecision(release('v4.0.0'), '3.1.2', notified);
      expect(d.banner).toBe(true);
      if (d.popup) {
        popups += 1;
        notified = 'v4.0.0';
      }
    }
    expect(popups).toBe(1);
  });

  it('after updating, nothing shows any more', () => {
    expect(updateDecision(release('v4.0.0'), '4.0.0', 'v4.0.0')).toEqual({ banner: false, popup: false });
  });
});

describe('the "told about" marker is remembered safely', () => {
  const store = (v: unknown) => ({ getItem: () => JSON.stringify(v), setItem: () => {} });

  it('Android keeps a valid release tag', () => {
    expect(loadPrefs(store({})).releaseNotified).toBe('');
    expect(loadPrefs(store({ releaseNotified: 'v3.2.0' })).releaseNotified).toBe('v3.2.0');
  });

  it.each(['3.2.0', 'v3.2', '<x>', 42, null, ['v3.2.0']])('Android drops %j', (v) => {
    expect(loadPrefs(store({ releaseNotified: v })).releaseNotified).toBe('');
  });
});

describe('the release workflow', () => {
  const workflow = readFileSync(join(root, '.github/workflows/release.yml'), 'utf8');

  it('makes the release notes from the version’s CHANGELOG section', () => {
    expect(workflow).toContain('CHANGELOG.md');
    expect(workflow).toMatch(/--notes-file notes\.md/);
  });

  it('docs tell whoever releases to write the Summary', () => {
    const releasing = readFileSync(join(root, 'docs/RELEASING.md'), 'utf8');
    const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    expect(releasing).toContain('### Summary');
    expect(agents).toContain('### Summary');
  });

  it('GitHub’s API is on both network allowlists (desktop proxy and Android plugin)', () => {
    const proxy = readFileSync(join(root, 'src/main/http-proxy.ts'), 'utf8');
    const plugin = readFileSync(join(root, 'android/app/src/main/java/dggr/android/app/DggNativePlugin.java'), 'utf8');
    expect(proxy).toContain("'api.github.com'");
    expect(plugin).toContain('"api.github.com"');
  });
});
