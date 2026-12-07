// Downloads are private to the main process. Only a newer, published release from this repository can supply
// the expected package's size and SHA-256. GitHub supplies these independently of its binary download endpoint.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { isNewer, isReleaseTag, LATEST_RELEASE_API, RELEASES_REPO } from '../renderer/core/releases';
import type { ReleaseInstallResult } from '../shared/ipc';
import { RELEASE_CDN_HOSTS, RELEASE_DOWNLOAD_HOST } from '../shared/release-hosts';

export type DesktopPackage = 'nsis' | 'portable' | 'pkg-x64' | 'pkg-arm64' | 'appimage' | 'deb' | 'tar';
const SUFFIX: Record<DesktopPackage, string> = {
  nsis: 'win-x64.exe',
  portable: 'portable.exe',
  'pkg-x64': 'mac-x64.pkg',
  'pkg-arm64': 'mac-arm64.pkg',
  appimage: 'linux-x86_64.AppImage',
  deb: 'linux-amd64.deb',
  tar: 'linux-x64.tar.gz',
};
const MAX_PACKAGE = 512 * 1024 * 1024;

/** Only messages written for the user go over IPC. OS and HTTP errors can contain private paths or signed URLs. */
export class ReleaseInstallError extends Error {}

function failureMessage(error: unknown): string {
  if (error instanceof ReleaseInstallError) return error.message;
  if (error instanceof Error && 'code' in error) {
    if (error.code === 'ENOSPC') return 'There is not enough disk space for the update. Free some space and try again.';
    if (['EACCES', 'EPERM', 'EROFS'].includes(String(error.code)))
      return 'DGGr could not write the update. Check write access to the installation and try again.';
  }
  return 'DGGr could not finish the update. Check your connection and try Update again.';
}

export function packageName(tag: string, kind: DesktopPackage): string {
  return `DGGr-${tag.slice(1)}-${SUFFIX[kind]}`;
}

interface Asset {
  size: number;
  digest: string;
  url: string;
}
function selectAsset(data: unknown, tag: string, name: string): Asset {
  const release = data as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown } | null;
  if (release?.tag_name !== tag || release.draft !== false || release.prerelease !== false)
    throw new ReleaseInstallError('The latest published release changed. Reopen Settings to check for updates.');
  const matches = Array.isArray(release.assets) ? release.assets.filter((a) => a && a.name === name) : [];
  const asset = matches[0];
  const url = `https://${RELEASE_DOWNLOAD_HOST}/${RELEASES_REPO}/releases/download/${tag}/${name}`;
  if (
    matches.length !== 1 ||
    asset.state !== 'uploaded' ||
    asset.browser_download_url !== url ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0 ||
    asset.size > MAX_PACKAGE ||
    typeof asset.digest !== 'string' ||
    !/^sha256:[0-9a-f]{64}$/i.test(asset.digest)
  )
    throw new ReleaseInstallError('GitHub has no verified package for this installation. Check the release page.');
  return { size: asset.size, digest: asset.digest.slice(7).toLowerCase(), url };
}

async function* chunks(response: Response, limit: number): AsyncGenerator<Uint8Array> {
  if (!response.body) throw new ReleaseInstallError('GitHub returned an empty response. Try Update again.');
  const reader = response.body.getReader();
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      bytes += value.byteLength;
      if (bytes > limit) throw new ReleaseInstallError('GitHub returned more data than expected. Try Update again.');
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

const checkStatus = (status: number) => {
  if (status !== 200) throw new ReleaseInstallError(`GitHub returned HTTP ${status}. Try Update again later.`);
};

type MetadataObserver = (response: NonNullable<ReleaseInstallResult['githubResponse']>) => void;

async function latestAsset(
  request: typeof fetch,
  signal: AbortSignal,
  tag: string,
  name: string,
  observe: MetadataObserver,
): Promise<Asset> {
  const response = await request(LATEST_RELEASE_API, {
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    signal,
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'DGGr-release-update' },
  });
  const retryAfter = response.headers.get('retry-after') ?? undefined;
  const remaining = response.headers.get('x-ratelimit-remaining') ?? undefined;
  const reset = response.headers.get('x-ratelimit-reset') ?? undefined;
  if (response.status === 403 || response.status === 429 || retryAfter || remaining !== undefined) {
    // A headerless 403 can be either an ordinary denial or a secondary limit. Only its short JSON response is needed.
    let body = '';
    if (response.status === 403 && !retryAfter && remaining !== '0') {
      const parts: Uint8Array[] = [];
      try {
        for await (const part of chunks(response, 8192)) parts.push(part);
        body = Buffer.concat(parts).toString('utf8');
      } catch {
        // The status and headers still apply if a proxy returned an oversized or unreadable error page.
      }
    }
    observe({ ok: response.ok, status: response.status, body, githubRateLimit: { retryAfter, remaining, reset } });
  }
  if (response.status !== 200) await response.body?.cancel().catch(() => {});
  checkStatus(response.status);
  const parts: Uint8Array[] = [];
  for await (const part of chunks(response, 1024 * 1024)) parts.push(part);
  return selectAsset(JSON.parse(Buffer.concat(parts).toString('utf8')), tag, name);
}

async function downloadResponse(request: typeof fetch, signal: AbortSignal, asset: Asset): Promise<Response> {
  let url = new URL(asset.url);
  for (let redirects = 0; redirects <= 4; redirects++) {
    const response = await request(url, {
      signal,
      credentials: 'omit',
      redirect: 'manual',
      cache: 'no-store',
      headers: { Accept: 'application/octet-stream', 'User-Agent': 'DGGr-release-update' },
    });
    if (response.status === 200) return response;
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) checkStatus(response.status);
    url = new URL(location!, url);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !RELEASE_CDN_HOSTS.has(url.hostname))
      throw new ReleaseInstallError('GitHub redirected the download to an unexpected location.');
  }
  throw new ReleaseInstallError('GitHub redirected the download too many times. Try Update again later.');
}

async function cacheMatches(file: string, asset: Asset): Promise<boolean> {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size !== asset.size) return false;
    const hash = createHash('sha256');
    for await (const bytes of createReadStream(file)) hash.update(bytes);
    return hash.digest('hex') === asset.digest;
  } catch {
    return false;
  }
}

async function verifiedFile(directory: string, name: string, asset: Asset, request: typeof fetch, signal: AbortSignal) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, name);
  if (await cacheMatches(file, asset)) return file;
  const partial = file + '.part';
  const response = await downloadResponse(request, signal, asset);
  const hash = createHash('sha256');
  let bytes = 0;
  async function* checkedChunks() {
    for await (const chunk of chunks(response, asset.size)) {
      hash.update(chunk);
      bytes += chunk.byteLength;
      yield chunk;
    }
  }
  try {
    const output = await fs.open(partial, 'wx', 0o600);
    try {
      await output.writeFile(checkedChunks(), { signal });
      await output.sync();
    } finally {
      await output.close();
    }
    if (bytes !== asset.size || hash.digest('hex') !== asset.digest)
      throw new ReleaseInstallError('The downloaded package failed verification. Try Update again.');
    await fs.rename(partial, file);
    return file;
  } finally {
    await response.body?.cancel().catch(() => {});
    await fs.rm(partial, { force: true }).catch(() => {});
  }
}

/** Remove interrupted downloads and packages now installed. A handed-off package stays available until a new launch. */
async function cleanCache(directory: string, current: string): Promise<void> {
  const names = await fs.readdir(directory).catch(() => [] as string[]);
  await Promise.all(
    names.map(async (name) => {
      const match = /^DGGr-(\d{1,4}\.\d{1,4}\.\d{1,4})-(.+?)(\.part)?$/.exec(name);
      if (!match || !Object.values(SUFFIX).includes(match[2]!)) return;
      if (match[3] || !isNewer(match[1]!, current))
        await fs.rm(path.join(directory, name), { force: true }).catch(() => {});
    }),
  );
}

export interface DesktopInstallOptions {
  directory: string;
  version: string;
  target: () => Promise<DesktopPackage>;
  handoff: (kind: DesktopPackage, file: string) => Promise<ReleaseInstallResult>;
  request?: typeof fetch;
}

export class DesktopReleaseInstaller {
  private active: { tag: string; result: Promise<ReleaseInstallResult> } | null = null;
  private shutdown = new AbortController();
  private ready: Promise<void>;

  constructor(private readonly options: DesktopInstallOptions) {
    this.ready = cleanCache(options.directory, options.version);
  }

  install(tag: unknown): Promise<ReleaseInstallResult> {
    if (!isReleaseTag(tag) || !isNewer(tag, this.options.version))
      return Promise.resolve({ ok: false, message: 'Choose a newer published release in Settings.' });
    if (this.active)
      return this.active.tag === tag
        ? this.active.result
        : Promise.resolve({ ok: false, message: 'Another update is already in progress.' });
    let githubResponse: ReleaseInstallResult['githubResponse'];
    const result = this.run(tag, (response) => {
      githubResponse = response;
    })
      .catch((error: unknown) => ({
        ok: false,
        message: failureMessage(error),
      }))
      .then((result) => (githubResponse ? { ...result, githubResponse } : result))
      .finally(() => {
        this.active = null;
      });
    this.active = { tag, result };
    return result;
  }

  stop(): void {
    this.shutdown.abort();
  }

  private async run(tag: string, observe: MetadataObserver): Promise<ReleaseInstallResult> {
    await this.ready;
    const { target, directory, request = fetch, handoff } = this.options;
    const kind = await target();
    const name = packageName(tag, kind);
    const signal = AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(10 * 60_000)]);
    const asset = await latestAsset(request, signal, tag, name, observe);
    const file = await verifiedFile(directory, name, asset, request, signal);
    signal.throwIfAborted();
    return handoff(kind, file);
  }
}
