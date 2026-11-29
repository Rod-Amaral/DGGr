import { execFile } from 'node:child_process';
import { constants, realpathSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { ReleaseInstallError } from './release-download';

const run = promisify(execFile);
const MANAGED = '.dggr-updates';
const OWNER = 'DGGr Linux tar updater v1\n';
const BUNDLE = /^DGGr-\d{1,4}\.\d{1,4}\.\d{1,4}-linux-x64$/;
const STAGE = /^build-[A-Za-z0-9]{6}$/;

/** Electron's normal fs exposes app.asar as a virtual directory. Validate the archive on disk. */
export async function tarAppArchiveIsFile(bundle: string): Promise<boolean> {
  const disk = (process.getBuiltinModule('original-fs') as typeof import('node:fs') | undefined)?.promises ?? fs;
  const archive = await disk.lstat(path.join(bundle, 'resources', 'app.asar'));
  return archive.isFile() && archive.size > 0;
}

/** A managed build's process.execPath points into staging. Autostart must keep using the normal launcher. */
export function tarLauncherPath(executable: string): string {
  const bundle = path.dirname(executable);
  const stage = path.dirname(bundle);
  const managed = path.dirname(stage);
  if (
    path.basename(executable) !== 'dggr' ||
    path.basename(managed) !== MANAGED ||
    !BUNDLE.test(path.basename(bundle)) ||
    !STAGE.test(path.basename(stage))
  )
    return executable;
  const launcher = path.join(path.dirname(managed), 'dggr');
  try {
    return realpathSync(launcher) === executable ? launcher : executable;
  } catch {
    return executable;
  }
}

// Only the bounded list of member names is buffered. tar streams the compressed file in both passes.
function tar(archive: string, args: string[]) {
  return run('/usr/bin/tar', [...args, '--gzip', '--file', archive], {
    env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
    maxBuffer: 2 * 1024 * 1024,
    timeout: 5 * 60_000,
  });
}

function checkMembers(list: string, root: string): void {
  const members = new Map<string, string>();
  const links = new Map<string, string>();
  let total = 0;
  for (const line of list.trimEnd().split('\n')) {
    // GNU tar with the C locale and numeric owners. Escaped/control characters aren't package names.
    const match = /^([-dl])[rwx-]{9}\s+\d+\/\d+\s+(\d+)\s+\S+\s+\S+ (.+)$/.exec(line);
    if (!match) throw new Error('Unsupported archive entry');
    const [, type, size, entry] = match;
    const [file, target, extra] = entry.split(' -> ');
    const name = file.replace(/\/$/, '');
    const parts = name.split('/');
    if (
      parts[0] !== root ||
      parts.some((p) => !/^[\w .()+@-]+$/.test(p) || p === '.' || p === '..') ||
      members.has(name) ||
      extra !== undefined ||
      (type === 'l') !== (target !== undefined)
    ) {
      throw new Error('Unexpected archive path');
    }
    members.set(name, type);
    // Only direct internal links to an archived file or directory. No traversal or chains.
    if (target !== undefined) {
      if (target.split('/').some((p) => !/^[\w .()+@-]+$/.test(p) || p === '.' || p === '..')) {
        throw new Error('Unexpected link target');
      }
      links.set(name, path.posix.join(path.posix.dirname(name), target));
    }
    total += Number(size);
    if (total > 2 * 1024 ** 3) throw new Error('Archive expands beyond the update size limit');
  }
  for (const name of members.keys()) {
    if (name !== root && members.get(path.posix.dirname(name)) !== 'd') throw new Error('Invalid parent directory');
  }
  for (const target of links.values()) {
    if (!['-', 'd'].includes(members.get(target) ?? '')) throw new Error('Missing or indirect link target');
  }
  if (
    members.get(root) !== 'd' ||
    members.get(root + '/dggr') !== '-' ||
    members.get(root + '/resources/app.asar') !== '-'
  ) {
    throw new Error('The DGGr executable or app resources are missing');
  }
}

async function marked(directory: string): Promise<boolean> {
  try {
    const stat = await fs.lstat(directory);
    const marker = path.join(directory, '.owner');
    const receipt = await fs.lstat(marker);
    return (
      stat.isDirectory() &&
      stat.uid === process.getuid!() &&
      (stat.mode & 0o077) === 0 &&
      receipt.isFile() &&
      receipt.size === Buffer.byteLength(OWNER) &&
      (await fs.readFile(marker, 'utf8')) === OWNER
    );
  } catch {
    return false;
  }
}

function mark(directory: string): Promise<void> {
  return fs.writeFile(path.join(directory, '.owner'), OWNER, { flag: 'wx', mode: 0o600 });
}

/** Keep the running build alive until the next update. Other files in the install directory are the user's. */
async function prune(managed: string, running: string): Promise<void> {
  for (const name of await fs.readdir(managed)) {
    const candidate = path.join(managed, name);
    if (!STAGE.test(name) || candidate === running || !(await marked(candidate))) continue;
    await fs.rm(candidate, { recursive: true, force: true });
  }
}

/**
 * Installs a digest-verified official archive into a private directory beside the original launcher.
 * Only that launcher is switched, with one rename, after the new bundle is complete.
 */
export async function installTarUpdate(archive: string, executable: string): Promise<string> {
  let stage: string | undefined;
  try {
    const root = path.basename(archive, '.tar.gz');
    if (!archive.endsWith('.tar.gz') || !BUNDLE.test(root)) throw new Error('Unexpected archive name');
    const current = await fs.realpath(executable);
    if (path.basename(current) !== 'dggr') throw new Error('Unexpected executable');
    const currentBundle = path.dirname(current);
    if (!(await tarAppArchiveIsFile(currentBundle))) throw new Error('Missing app resources');
    const parent = path.dirname(currentBundle);
    const inManaged = path.basename(path.dirname(parent)) === MANAGED;
    const launcher = tarLauncherPath(current);
    const installDir = path.dirname(launcher);
    const managed = path.join(installDir, MANAGED);
    const original = await fs.lstat(launcher);
    if (inManaged) {
      if (
        launcher === current ||
        !(await marked(parent)) ||
        !original.isSymbolicLink() ||
        (await fs.realpath(launcher)) !== current
      ) {
        throw new ReleaseInstallError(
          'The original launcher changed. Start DGGr from that launcher, or choose a package on the release page.',
        );
      }
    } else if (!original.isFile()) {
      throw new Error('The installed launcher is not a regular file');
    }
    await fs.access(installDir, constants.W_OK);
    try {
      await fs.mkdir(managed, { mode: 0o700 });
      await mark(managed);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    if (!(await marked(managed)))
      throw new ReleaseInstallError(
        'DGGr cannot use the existing .dggr-updates folder. Choose another installation folder or update from the release page.',
      );
    const { stdout } = await tar(archive, [
      '--list',
      '--verbose',
      '--numeric-owner',
      '--quoting-style=escape',
      '--full-time',
      '--utc',
    ]);
    checkMembers(stdout, root);
    // Reclaim abandoned downloads before allocating the next bundle, including after an interrupted update.
    await prune(managed, parent).catch(() => {});
    stage = await fs.mkdtemp(path.join(managed, 'build-'));
    await mark(stage);
    await tar(archive, [
      '--extract',
      '--directory',
      stage,
      '--no-same-owner',
      '--no-same-permissions',
      '--no-xattrs',
      '--no-acls',
      '--no-selinux',
      '--keep-old-files',
    ]);
    const next = path.join(stage, root, 'dggr');
    const binary = await fs.lstat(next);
    if ((await fs.realpath(next)) !== next || !binary.isFile() || !binary.size)
      throw new Error('Missing updated executable');
    await fs.access(next, constants.X_OK);
    if (!(await tarAppArchiveIsFile(path.join(stage, root)))) throw new Error('Missing updated resources');
    const link = path.join(stage, '.launcher');
    await fs.symlink(path.relative(installDir, next), link);
    const previous = await fs.lstat(launcher);
    if (previous.dev !== original.dev || previous.ino !== original.ino || (await fs.realpath(launcher)) !== current) {
      throw new Error('The launcher changed during the update');
    }
    await fs.rename(link, launcher);
    stage = undefined; // The stable launcher now uses this build.
    return launcher;
  } catch (err) {
    if (stage) await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
    if (err instanceof ReleaseInstallError) throw err;
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOSPC')
      throw new ReleaseInstallError('Free some space in the installation folder, then try Update again.');
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
      throw new ReleaseInstallError(
        'Check that DGGr can write to its installation folder and run the extracted program, or use the release page.',
      );
    }
    throw new ReleaseInstallError(
      'DGGr could not unpack and verify the tar installation. Try Update again, or choose another package on the release page.',
    );
  }
}
