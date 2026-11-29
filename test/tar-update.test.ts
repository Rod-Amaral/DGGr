import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installTarUpdate, tarAppArchiveIsFile, tarLauncherPath } from '../src/main/tar-update';

const run = promisify(execFile);

describe('the tar bundle’s physical app.asar', () => {
  let bundle: string;
  let archive: string;

  beforeEach(async () => {
    bundle = await fs.mkdtemp(path.join(os.tmpdir(), 'dggr-asar-test-'));
    await fs.mkdir(path.join(bundle, 'resources'));
    archive = path.join(bundle, 'resources', 'app.asar');
  });
  afterEach(async () => {
    await fs.rm(bundle, { recursive: true, force: true });
  });

  it('uses Electron’s original-fs when the normal filesystem sees a directory', async () => {
    await fs.mkdir(archive);
    const lstat = vi.fn().mockResolvedValue({ isFile: () => true, size: 1234 });
    const builtin = vi.spyOn(process, 'getBuiltinModule').mockReturnValueOnce({ promises: { lstat } });
    try {
      expect(await tarAppArchiveIsFile(bundle)).toBe(true);
      expect(builtin).toHaveBeenCalledWith('original-fs');
      expect(lstat).toHaveBeenCalledExactlyOnceWith(archive);
    } finally {
      builtin.mockRestore();
    }
  });

  it('requires a nonempty regular file with Node’s filesystem', async () => {
    await fs.writeFile(archive, 'archive contents');
    expect(await tarAppArchiveIsFile(bundle)).toBe(true);
    await fs.truncate(archive, 0);
    expect(await tarAppArchiveIsFile(bundle)).toBe(false);
    await fs.unlink(archive);
    await fs.mkdir(archive);
    expect(await tarAppArchiveIsFile(bundle)).toBe(false);
  });
});

describe.runIf(process.platform === 'linux')('the extracted Linux tar installation', () => {
  let temp: string;
  let installed: string;
  let launcher: string;
  let managed: string;

  async function bundle(folder: string, version: string): Promise<void> {
    await fs.mkdir(path.join(folder, 'resources'), { recursive: true });
    await fs.writeFile(path.join(folder, 'resources', 'app.asar'), version);
    await fs.writeFile(path.join(folder, 'dggr'), `#!/bin/sh\necho ${version}\n`, { mode: 0o755 });
  }

  async function archive(version: string, change?: (folder: string) => Promise<void>): Promise<string> {
    const root = `DGGr-${version}-linux-x64`;
    const folder = path.join(temp, root);
    await bundle(folder, version);
    await change?.(folder);
    const file = folder + '.tar.gz';
    await run('/usr/bin/tar', ['--create', '--gzip', '--file', file, '--directory', temp, root]);
    return file;
  }

  beforeEach(async () => {
    temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dggr-update-test-'));
    installed = path.join(temp, 'My chat app');
    launcher = path.join(installed, 'dggr');
    managed = path.join(installed, '.dggr-updates');
    await bundle(installed, '1.0.0');
    await fs.writeFile(path.join(installed, 'notes.txt'), 'keep');
  });

  afterEach(async () => {
    await fs.rm(temp, { recursive: true, force: true });
  });

  it('switches the original launcher, preserves neighbouring files, and bounds old private builds', async () => {
    expect(tarLauncherPath(launcher)).toBe(launcher);
    const second = await archive('2.0.0', (dir) => fs.symlink('dggr', path.join(dir, 'another-name')));
    expect(await installTarUpdate(second, launcher)).toBe(launcher);
    expect((await run(launcher)).stdout.trim()).toBe('2.0.0');
    const running = await fs.realpath(launcher);
    expect(tarLauncherPath(running)).toBe(launcher);
    expect(await fs.realpath(path.join(path.dirname(running), 'another-name'))).toBe(running);
    // An unrelated directory, even one resembling our staging name, must survive cleanup.
    const unrelated = path.join(managed, 'build-ABCDEF');
    await fs.mkdir(unrelated, { mode: 0o700 });
    await fs.writeFile(path.join(unrelated, 'user-file'), 'keep');
    expect(await installTarUpdate(await archive('3.0.0'), running)).toBe(launcher);
    expect((await run(launcher)).stdout.trim()).toBe('3.0.0');
    expect((await run(running)).stdout.trim()).toBe('2.0.0');
    expect(await installTarUpdate(await archive('4.0.0'), launcher)).toBe(launcher);
    expect((await run(launcher)).stdout.trim()).toBe('4.0.0');
    expect(tarLauncherPath(await fs.realpath(launcher))).toBe(launcher);
    await expect(fs.stat(running)).rejects.toHaveProperty('code', 'ENOENT');
    expect(await fs.readFile(path.join(installed, 'notes.txt'), 'utf8')).toBe('keep');
    expect(await fs.readFile(path.join(unrelated, 'user-file'), 'utf8')).toBe('keep');
    expect((await fs.readdir(managed)).filter((name) => name.startsWith('build-'))).toHaveLength(3);
  });

  it('preserves the original launcher after an incomplete bundle or a non-executable update', async () => {
    const missing = await archive('2.0.0', (dir) => fs.unlink(path.join(dir, 'resources', 'app.asar')));
    const noExec = await archive('3.0.0', (dir) => fs.chmod(path.join(dir, 'dggr'), 0o600));
    const dangling = await archive('4.0.0', (dir) => fs.symlink('unknown', path.join(dir, 'missing')));
    for (const file of [missing, noExec, dangling]) {
      await expect(installTarUpdate(file, launcher)).rejects.toThrow('release page');
      expect((await run(launcher)).stdout.trim()).toBe('1.0.0');
      expect((await fs.readdir(managed)).filter((name) => name.startsWith('build-'))).toEqual([]);
    }
  });

  it('respects an existing directory and a launcher the user replaced', async () => {
    await fs.mkdir(managed, { mode: 0o700 });
    const second = await archive('2.0.0');
    await expect(installTarUpdate(second, launcher)).rejects.toThrow('release page');
    expect(await fs.readdir(managed)).toEqual([]);
    await fs.rmdir(managed);
    await installTarUpdate(second, launcher);
    const running = await fs.realpath(launcher);
    await fs.unlink(launcher);
    await fs.writeFile(launcher, 'my launcher');
    expect(tarLauncherPath(running)).toBe(running);
    await expect(installTarUpdate(await archive('3.0.0'), running)).rejects.toThrow('release page');
    expect(await fs.readFile(launcher, 'utf8')).toBe('my launcher');
  });
});
