'use strict';

const fs = require('node:fs/promises');
const disk = require('original-fs').promises;
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

// Runs in Electron's main process. The self-test launcher removes its temporary profile after Electron exits.
module.exports = async function checkTarAsar({ app, tarAppArchiveIsFile, installTarUpdate }, check) {
  const temp = await disk.mkdtemp(path.join(app.getPath('userData'), 'tar-update-'));
  const bundle = async (name) => {
    const dir = path.join(temp, name);
    await disk.mkdir(path.join(dir, 'resources'), { recursive: true });
    await disk.copyFile(path.join(process.resourcesPath, 'default_app.asar'), path.join(dir, 'resources', 'app.asar'));
    return dir;
  };
  const current = await bundle('existing installation');
  const asar = path.join(current, 'resources', 'app.asar');
  const virtual = await fs.lstat(asar);
  check(
    'updates: the tar updater accepts a physical app.asar that Electron can browse as a directory',
    (await fs.readdir(asar)).includes('package.json') && (await tarAppArchiveIsFile(current)),
    { electronReportsDirectory: virtual.isDirectory() },
  );

  // On Linux, exercise both the installed-bundle and staged-bundle checks through the real update entry point.
  if (process.platform !== 'linux') return;
  const name = 'DGGr-2.0.0-linux-x64';
  const next = await bundle(name);
  const launcher = path.join(current, 'dggr');
  await disk.writeFile(launcher, 'current fixture', { mode: 0o755 });
  await disk.writeFile(path.join(next, 'dggr'), 'updated fixture', { mode: 0o755 });
  const file = path.join(temp, name + '.tar.gz');
  await promisify(execFile)('/usr/bin/tar', ['--create', '--gzip', '--file', file, '--directory', temp, name]);
  const installed = await installTarUpdate(file, launcher);
  check(
    'updates: Electron switches a tar installation containing real app.asar archives',
    installed === launcher && (await disk.readFile(installed, 'utf8')) === 'updated fixture',
  );
};
