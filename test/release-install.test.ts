import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LATEST_RELEASE_API, RELEASES_REPO } from '../src/renderer/core/releases';
import { DesktopReleaseInstaller, packageName, type DesktopPackage } from '../src/main/release-download';
import { desktopPackage, installDebianPackage, replaceAppImage } from '../src/main/desktop-release';

vi.mock('electron', () => ({ app: {}, shell: {} }));
vi.mock('../src/main/standalone-update', () => ({ handoffStandalone: vi.fn() }));

const tag = 'v10.0.0';
const name = 'DGGr-10.0.0-win-x64.exe';
const bytes = Buffer.from('test data, never executed');
const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const url = `https://github.com/${RELEASES_REPO}/releases/download/${tag}/${name}`;
const asset = { name, size: bytes.length, browser_download_url: url, state: 'uploaded', digest };
const release = { tag_name: tag, draft: false, prerelease: false, assets: [asset] };
let directory = '';
beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dggr-update-test-'));
});
afterEach(async () => {
  await fs.rm(directory, { recursive: true, force: true });
});

function setup(metadata: unknown = release, binary: () => Response = () => new Response(bytes)) {
  const request = vi.fn<typeof fetch>(async (input) => {
    if (String(input) === LATEST_RELEASE_API) return Response.json(metadata);
    if (String(input) === url)
      return new Response(null, {
        status: 302,
        headers: { location: 'https://release-assets.githubusercontent.com/download' },
      });
    if (String(input) === 'https://release-assets.githubusercontent.com/download') return binary();
    throw new Error('Unexpected URL');
  });
  const handoff = vi.fn(async (_kind: DesktopPackage, file: string) => {
    expect(await fs.readFile(file)).toEqual(bytes);
    return { ok: true, message: 'Opened' };
  });
  const updates = new DesktopReleaseInstaller({
    directory,
    version: '3.2.1',
    request,
    target: async () => 'nsis',
    handoff,
  });
  return { request, handoff, updates };
}

describe('desktop release installation', () => {
  it('checks the latest release, verifies a single download and hands off once for overlapping requests', async () => {
    const { request, handoff, updates } = setup();
    const first = updates.install(tag);
    expect(updates.install(tag)).toBe(first);
    expect((await updates.install('v11.0.0')).ok).toBe(false);
    expect((await first).ok).toBe(true);
    expect(handoff).toHaveBeenCalledExactlyOnceWith('nsis', path.join(directory, name));
    expect(request.mock.calls.map(([input]) => String(input))).toEqual([
      LATEST_RELEASE_API,
      url,
      'https://release-assets.githubusercontent.com/download',
    ]);
    for (const [, init] of request.mock.calls) {
      expect(init?.credentials).toBe('omit');
      expect(init?.redirect).not.toBe('follow');
      expect(new Headers(init?.headers).has('cookie')).toBe(false);
    }
    // If the user cancelled the system installer, a retry rechecks GitHub and the cached bytes.
    expect((await updates.install(tag)).ok).toBe(true);
    expect(request).toHaveBeenCalledTimes(4);
    expect(request.mock.calls[3]![0]).toBe(LATEST_RELEASE_API);
    await fs.writeFile(path.join(directory, name), Buffer.alloc(bytes.length));
    expect((await updates.install(tag)).ok).toBe(true);
    expect(request).toHaveBeenCalledTimes(7);
  });

  it('passes GitHub metadata limits to the shared cooldown without beginning a download', async () => {
    const { request, handoff, updates } = setup();
    request.mockResolvedValueOnce(Response.json({ message: 'secondary rate limit' }, { status: 403 }));
    const first = await updates.install(tag);
    expect(first.githubResponse).toMatchObject({
      ok: false,
      status: 403,
      body: JSON.stringify({ message: 'secondary rate limit' }),
    });
    request.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '180' } }));
    const second = await updates.install(tag);
    expect(second.githubResponse).toMatchObject({ ok: false, status: 429, githubRateLimit: { retryAfter: '180' } });
    expect(request).toHaveBeenCalledTimes(2);
    expect(handoff).not.toHaveBeenCalled();
  });

  it.each(['https://example.org/a.exe', '../x', 'v3.2.1', 'v2.9.0', 42])(
    'rejects %s before any network request',
    async (bad) => {
      const { updates, handoff, request } = setup();
      expect((await updates.install(bad)).ok).toBe(false);
      expect(request).not.toHaveBeenCalled();
      expect(handoff).not.toHaveBeenCalled();
    },
  );

  it('keeps URLs and private paths from low-level errors out of the user message', async () => {
    const { updates, request } = setup();
    request.mockRejectedValueOnce(new Error('https://private.example/signed-location'));
    expect(await updates.install(tag)).toEqual({
      ok: false,
      message: 'DGGr could not finish the update. Check your connection and try Update again.',
    });
  });

  it.each([
    { ...release, tag_name: 'v11.0.0' },
    { ...release, draft: true },
    { ...release, prerelease: true },
    { ...release, assets: [] },
    { ...release, assets: [asset, asset] },
    ...[
      { digest: null },
      { digest: 'sha256:bad' },
      { state: 'new' },
      { size: 0 },
      { size: 2 ** 30 },
      { name: '../' + name },
      { browser_download_url: 'https://elsewhere.example/file.exe' },
    ].map((change) => ({ ...release, assets: [{ ...asset, ...change }] })),
  ])('rejects stale or unverified metadata without downloading', async (metadata) => {
    const { updates, handoff, request } = setup(metadata);
    expect((await updates.install(tag)).ok).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
    expect(handoff).not.toHaveBeenCalled();
  });

  it.each([
    'http://release-assets.githubusercontent.com/x',
    'https://elsewhere.example/x',
    'https://user@release-assets.githubusercontent.com/x',
    'https://release-assets.githubusercontent.com:4040/x',
  ])('refuses a redirect to %s before making the request', async (location) => {
    const { updates, handoff, request } = setup();
    request
      .mockResolvedValueOnce(Response.json(release))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location } }));
    expect((await updates.install(tag)).ok).toBe(false);
    expect(request).toHaveBeenCalledTimes(2);
    expect(handoff).not.toHaveBeenCalled();
  });

  it.each([Buffer.alloc(bytes.length - 1), Buffer.alloc(bytes.length + 1), Buffer.alloc(bytes.length)])(
    'discards a truncated, oversized, or corrupt transfer and permits a retry',
    async (bad) => {
      let contents = bad;
      const { updates, handoff } = setup(release, () => new Response(contents));
      expect((await updates.install(tag)).ok).toBe(false);
      expect(handoff).not.toHaveBeenCalled();
      expect(await fs.readdir(directory)).toEqual([]);
      contents = bytes;
      expect((await updates.install(tag)).ok).toBe(true);
    },
  );

  it('prunes only previous completed packages and incomplete transfers when the app restarts', async () => {
    for (const filename of ['DGGr-2.0.0-win-x64.exe', name + '.part', name, 'keep-me']) {
      await fs.writeFile(path.join(directory, filename), 'previous data');
    }
    const { updates } = setup();
    expect((await updates.install(tag)).ok).toBe(true);
    expect((await fs.readdir(directory)).sort()).toEqual([name, 'keep-me'].sort());
  });
});

describe('desktop package selection', () => {
  it.each([
    ['win32', 'x64', false, false, false, 'win-x64.exe'],
    ['win32', 'x64', true, false, false, 'portable.exe'],
    ['darwin', 'x64', false, false, false, 'mac-x64.pkg'],
    ['darwin', 'arm64', false, false, false, 'mac-arm64.pkg'],
    ['linux', 'x64', false, true, false, 'linux-x86_64.AppImage'],
    ['linux', 'x64', false, false, true, 'linux-amd64.deb'],
    ['linux', 'x64', false, false, false, 'linux-x64.tar.gz'],
  ] as const)(
    'selects the published artifact for %s/%s (%s, %s, %s)',
    (platform, arch, portable, image, deb, suffix) => {
      expect(packageName(tag, desktopPackage(platform, arch, portable, image, deb))).toBe('DGGr-10.0.0-' + suffix);
    },
  );
  it('rejects an unsupported architecture', () => {
    expect(() => desktopPackage('linux', 'arm64', false, true, false)).toThrow('no desktop package');
  });
  it('replaces the AppImage at its existing location only after staging succeeds', async () => {
    const installed = path.join(directory, 'My DGGr.AppImage');
    const downloaded = path.join(directory, 'new-image');
    const old = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0, 0x41, 0x49, 2]);
    await fs.writeFile(installed, old);
    await expect(replaceAppImage(downloaded, installed)).rejects.toThrow();
    expect(await fs.readFile(installed)).toEqual(old);
    await fs.writeFile(downloaded, bytes);
    await replaceAppImage(downloaded, installed);
    expect(await fs.readFile(installed)).toEqual(bytes);
    expect((await fs.readdir(directory)).sort()).toEqual(['My DGGr.AppImage', 'new-image'].sort());
    await expect(replaceAppImage(downloaded, installed)).rejects.toThrow('could not be identified');
  });
});

describe('Debian package handoff', () => {
  const file = "/home/test/user's files/DGGr-10.0.0-linux-amd64.deb";
  const supported = { stdout: '.InstallPackageFiles method asssa{sv} - -' };
  it.each([
    ['installed 10.0.0', 'has been updated'],
    ['installed 10.0.0-1', 'has been updated'],
    ['installed 3.2.1', 'installer received'],
    ['unpacked 10.0.0', 'installer received'],
  ])('reports the confirmed package state %s', async (status, message) => {
    const run = vi
      .fn<(exe: string, args: string[]) => Promise<{ stdout: string }>>()
      .mockResolvedValueOnce(supported)
      .mockResolvedValueOnce({ stdout: '' })
      .mockResolvedValueOnce({ stdout: status });
    const result = await installDebianPackage(file, run);
    expect(result?.ok).toBe(true);
    expect(result?.message).toContain(message);
    expect(run.mock.calls[1]?.[0]).toBe('/usr/bin/busctl');
    expect(run.mock.calls[1]?.[1]).toContain(file);
    expect(run.mock.calls[2]?.[0]).toBe('/usr/bin/dpkg-query');
  });
  it('falls back to the desktop package handler only when the PackageKit session helper is unavailable', async () => {
    const missing = vi.fn().mockRejectedValue(new Error('missing'));
    expect(await installDebianPackage(file, missing)).toBeNull();
    expect(missing).toHaveBeenCalledTimes(1);
    const canceled = vi.fn().mockResolvedValueOnce(supported).mockRejectedValueOnce(new Error('canceled'));
    expect(await installDebianPackage(file, canceled)).toMatchObject({
      ok: false,
      message: expect.stringContaining('canceled'),
    });
    expect(canceled).toHaveBeenCalledTimes(2);
  });
});
