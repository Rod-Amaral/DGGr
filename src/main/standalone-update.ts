import { app } from 'electron';
import { fork } from 'node:child_process';
import { copyFile, lstat, mkdtemp } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join } from 'node:path';
import type { ReleaseInstallResult } from '../shared/ipc';
import { cleanPortableStage } from './portable-worker';
import { ReleaseInstallError } from './release-download';
import { installTarUpdate } from './tar-update';

async function preparePortable(file: string): Promise<void> {
  const target = process.env.PORTABLE_EXECUTABLE_FILE;
  if (!target || !isAbsolute(target) || extname(target).toLowerCase() !== '.exe' || !(await lstat(target)).isFile()) {
    throw new ReleaseInstallError(
      'DGGr could not locate its portable executable. Open the portable copy and try again.',
    );
  }
  const stage = await mkdtemp(join(dirname(target), '.dggr-portable-'));
  try {
    const worker = join(stage, 'worker.cjs');
    await copyFile(file, join(stage, 'new.exe'));
    await copyFile(target, join(stage, 'previous.exe'));
    await copyFile(join(__dirname, 'portable-worker.js'), worker);
    // Run the helper outside app.asar. Wait for its handshake before quitting so a
    // disabled RunAsNode fuse or an unwritable portable drive leaves DGGr running.
    const child = fork(worker, [target], {
      execPath: process.execPath,
      execArgv: [],
      cwd: dirname(target),
      detached: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ELECTRON_NO_ASAR: '1' },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    await new Promise<void>((resolve, reject) => {
      const finish = (ready: boolean) => {
        clearTimeout(timer);
        child.off('exit', failed);
        child.off('error', failed);
        child.off('message', received);
        if (ready) resolve();
        else reject(new ReleaseInstallError('The portable update helper could not start. DGGr will stay open.'));
      };
      const failed = () => finish(false);
      const received = (message: unknown) => finish(message === 'ready');
      const timer = setTimeout(failed, 15_000);
      child.once('exit', failed);
      child.once('error', failed);
      child.once('message', received);
      child.send('install', (err) => {
        if (err) failed();
      });
    }).catch((err: unknown) => {
      child.kill();
      throw err;
    });
    child.unref();
    child.channel?.unref();
  } catch (error) {
    await cleanPortableStage(stage);
    throw error;
  }
}

export async function handoffStandalone(kind: 'portable' | 'tar', verifiedFile: string): Promise<ReleaseInstallResult> {
  if (kind === 'portable') await preparePortable(verifiedFile);
  else {
    const launcher = await installTarUpdate(verifiedFile, process.execPath);
    app.relaunch({ execPath: launcher });
  }
  setImmediate(() => app.quit());
  return { ok: true, message: 'Restarting DGGr to finish the update.' };
}
