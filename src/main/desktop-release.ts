import { app, shell } from 'electron';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ReleaseInstallResult } from '../shared/ipc';
import { DesktopReleaseInstaller, ReleaseInstallError, type DesktopPackage } from './release-download';
import { handoffStandalone } from './standalone-update';

const runFile = promisify(execFile);

type LinuxTool = (executable: string, args: string[]) => Promise<{ stdout: string }>;
const runLinuxTool: LinuxTool = (executable, args) =>
  runFile(executable, args, { env: { ...process.env, LC_ALL: 'C' }, maxBuffer: 128 * 1024 });

/** PackageKit's desktop session helper owns the consent, authentication and package-manager dialogs. */
export async function installDebianPackage(file: string, run = runLinuxTool): Promise<ReleaseInstallResult | null> {
  const bus = '/usr/bin/busctl';
  const service = 'org.freedesktop.PackageKit';
  const endpoint = [service, '/org/freedesktop/PackageKit', service + '.Modify2'];
  const available = await run(bus, ['--user', '--timeout=5s', 'introspect', ...endpoint]).catch(() => null);
  if (!available || !/\bInstallPackageFiles\s+method\b/.test(available.stdout)) return null;
  try {
    // busctl takes typed array elements as separate argv entries, including paths with quotes or spaces.
    await run(bus, [
      '--user',
      '--timeout=15min',
      'call',
      ...endpoint,
      'InstallPackageFiles',
      'asssa{sv}',
      '1',
      file,
      'show-confirm-install,show-progress,show-warning,show-finished',
      'dggr.desktop',
      '0',
    ]);
  } catch {
    // Once consent has been requested, never launch a second installer after cancellation or failure.
    return { ok: false, message: 'The Debian installation was canceled or could not finish. You can retry Update.' };
  }
  // Some desktop helpers reply as soon as they open. Only claim installation when dpkg confirms that version.
  const installed = await run('/usr/bin/dpkg-query', ['-W', '-f=${db:Status-Status} ${Version}', 'dggr']).catch(
    () => null,
  );
  const version = /^installed (\d+\.\d+\.\d+)(?:-[\w.+~]+)?$/.exec(installed?.stdout.trim() ?? '')?.[1];
  const finished = version && path.basename(file) === `DGGr-${version}-linux-amd64.deb`;
  return {
    ok: true,
    message: finished
      ? 'DGGr has been updated. Quit and reopen it to use the new version.'
      : 'The Debian package installer received the update. Complete its prompts, then quit and reopen DGGr.',
  };
}

export function desktopPackage(
  platform: string,
  arch: string,
  portable: boolean,
  appImage: boolean,
  deb: boolean,
): DesktopPackage {
  if (platform === 'win32' && arch === 'x64') return portable ? 'portable' : 'nsis';
  if (platform === 'darwin' && (arch === 'arm64' || arch === 'x64')) return arch === 'arm64' ? 'pkg-arm64' : 'pkg-x64';
  if (platform === 'linux' && arch === 'x64') return appImage ? 'appimage' : deb ? 'deb' : 'tar';
  throw new ReleaseInstallError('This release has no desktop package for your operating system and architecture.');
}

async function target(): Promise<DesktopPackage> {
  let deb = false;
  if (process.platform === 'linux' && !process.env.APPIMAGE) {
    // A tar installation can also run on Debian. Ask which package owns this executable.
    const owner = await runFile('/usr/bin/dpkg-query', ['-S', process.execPath], { timeout: 5_000 }).catch(() => null);
    deb = !!owner && /^dggr(?::[\w-]+)?: /.test(owner.stdout);
  }
  return desktopPackage(
    process.platform,
    process.arch,
    !!process.env.PORTABLE_EXECUTABLE_FILE,
    !!process.env.APPIMAGE,
    deb,
  );
}

/** Stage beside the running AppImage so rename is atomic even if the download cache is on another filesystem. */
export async function replaceAppImage(file: string, installed: string): Promise<void> {
  if (!path.isAbsolute(installed))
    throw new ReleaseInstallError('The current AppImage location could not be identified.');
  const current = await fs.lstat(installed);
  if (!current.isFile()) throw new ReleaseInstallError('The current AppImage is not a regular file.');
  const image = await fs.open(installed, 'r');
  try {
    const header = Buffer.alloc(11);
    await image.read(header, 0, header.length, 0);
    if (
      !header.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) ||
      !header.subarray(8, 11).equals(Buffer.from([0x41, 0x49, 0x02]))
    )
      throw new ReleaseInstallError('The current executable could not be identified as a DGGr AppImage.');
  } finally {
    await image.close();
  }
  const tempDir = await fs.mkdtemp(path.join(path.dirname(installed), '.dggr-update-'));
  const replacement = path.join(tempDir, 'DGGr.AppImage');
  try {
    await fs.copyFile(file, replacement, fs.constants.COPYFILE_EXCL);
    await fs.chmod(replacement, (current.mode & 0o777) | 0o100);
    await fs.rename(replacement, installed);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function handoff(kind: DesktopPackage, file: string): Promise<ReleaseInstallResult> {
  // Node writes local files directly. Mark Internet downloads so SmartScreen and Gatekeeper can apply the user's policy.
  if (process.platform === 'win32') await fs.writeFile(file + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n');
  if (process.platform === 'darwin') {
    const mark = `0081;${Math.floor(Date.now() / 1000).toString(16)};DGGr;${randomUUID()}`;
    await runFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', mark, file]);
  }
  if (kind === 'portable' || kind === 'tar') return handoffStandalone(kind, file);
  if (kind === 'appimage') {
    const installed = process.env.APPIMAGE!;
    await replaceAppImage(file, installed);
    app.relaunch({ execPath: installed, args: [] });
    setImmediate(() => app.quit());
    return { ok: true, message: 'DGGr is restarting with the updated AppImage.' };
  }
  if (kind === 'deb') {
    const result = await installDebianPackage(file);
    if (result) return result;
  }
  const error = await shell.openPath(file);
  if (error) {
    shell.showItemInFolder(file);
    return {
      ok: false,
      message: 'The package was verified. Open the selected file with your system installer to finish updating.',
    };
  }
  if (kind === 'deb') return { ok: true, message: 'Install the opened Debian package, then quit and reopen DGGr.' };
  // Exit through before-quit so settings are saved and close-to-tray cannot hold the installed files open.
  setImmediate(() => app.quit());
  return {
    ok: true,
    message:
      kind === 'nsis'
        ? 'The Windows installer is open. Follow its prompts to update DGGr.'
        : 'The macOS installer is open. Follow its prompts, then open DGGr from Applications.',
  };
}

export function createDesktopInstaller(): DesktopReleaseInstaller {
  return new DesktopReleaseInstaller({
    directory: path.join(app.getPath('userData'), 'release-updates'),
    version: app.getVersion(),
    target,
    handoff,
  });
}
