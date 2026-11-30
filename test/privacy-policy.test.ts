// PRIVACY.md is the published privacy policy (Microsoft Store policy 10.5.1). Every service the app can contact
// must be named in it. When this fails, don't just add the domain to PRIVACY.md: a new service means the policy
// changes, and AGENTS.md rule 14 says to stop and agree the new wording with the user first.

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RELEASE_CDN_HOSTS, RELEASE_DOWNLOAD_HOST } from '../src/shared/release-hosts';
import { UPLOAD_HOSTS } from '../src/shared/uploads';

const root = path.join(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

/** The quoted host names inside the first `ALLOWED_HOSTS` declaration of a source file. */
function allowedHosts(source: string, end: string): string[] {
  const start = source.indexOf('ALLOWED_HOSTS');
  expect(start, 'ALLOWED_HOSTS not found').toBeGreaterThanOrEqual(0);
  const block = source.slice(start, source.indexOf(end, start));
  return [...block.matchAll(/['"]([a-z0-9-]+(?:\.[a-z0-9-]+)+)['"]/g)].map((m) => m[1]);
}

function findFile(dir: string, name: string): string {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== 'build') {
      const found = findFile(rel, name);
      if (found) return found;
    } else if (entry.name === name) return rel;
  }
  return '';
}

/** The registrable domain, e.g. api-v2.rustlesearch.dev -> rustlesearch.dev. */
const domain = (host: string) => host.split('.').slice(-2).join('.');

describe('privacy policy', () => {
  const desktop = allowedHosts(read('src/main/http-proxy.ts'), ']);');
  const androidFile = findFile('android/app/src', 'DggNativePlugin.java');
  const android = allowedHosts(read(androidFile), '));');
  const sockets = [...read('src/main/client-config.ts').matchAll(/wss:\/\/([a-z0-9.-]+)/g)].map((m) => m[1]);
  const hosts = new Set([
    ...desktop,
    ...android,
    ...sockets,
    RELEASE_DOWNLOAD_HOST,
    ...RELEASE_CDN_HOSTS,
    ...UPLOAD_HOSTS.map((h) => new URL(h.url).hostname),
  ]);

  it('finds the hosts it checks', () => {
    expect(desktop).toContain('www.destiny.gg');
    expect(android).toContain('www.destiny.gg');
    expect(sockets).toContain('chat.destiny.gg');
  });

  it('names every service the app can contact (AGENTS.md rule 14)', () => {
    const policy = read('PRIVACY.md').toLowerCase();
    const missing = [...new Set([...hosts].map(domain))].filter((d) => !policy.includes(d));
    expect(missing, 'not in PRIVACY.md: ask the user before changing the policy').toEqual([]);
  });
});
