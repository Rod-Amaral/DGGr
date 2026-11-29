// A Windows portable launcher keeps its own .exe locked until Electron exits.
// This helper runs under the bundled Node runtime and outlives the app.
import { spawn } from 'node:child_process';
import { rename, rm, rmdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const PORTABLE_FAILURE_ARG = '--dggr-portable-update-failed';

export async function cleanPortableStage(stage: string): Promise<void> {
  for (const name of ['new.exe', 'previous.exe', 'worker.cjs']) {
    await rm(join(stage, name), { force: true }).catch(() => {});
  }
  await rmdir(stage).catch(() => {});
}

async function replaceAfterExit(staged: string, target: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      await rename(staged, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if ((code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') || Date.now() >= deadline) throw error;
      await delay(250);
    }
  }
}

function launch(target: string, args: string[]): Promise<void> {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_NO_ASAR;
  return new Promise((resolve, reject) => {
    const child = spawn(target, args, { cwd: dirname(target), detached: true, env, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

export async function replacePortable(
  stage: string,
  target: string,
  start: (target: string, args: string[]) => Promise<void> = launch,
): Promise<void> {
  let replaced = false;
  try {
    await replaceAfterExit(join(stage, 'new.exe'), target);
    replaced = true;
    await start(target, []);
  } catch {
    if (replaced) await replaceAfterExit(join(stage, 'previous.exe'), target);
    await start(target, [PORTABLE_FAILURE_ARG]);
  }
  // If recovery itself fails, leave the previous executable available in the staging directory.
  await cleanPortableStage(stage);
}

if (process.env.ELECTRON_RUN_AS_NODE === '1' && process.send && require.main === module) {
  const target = process.argv[2]!;
  const stage = __dirname;
  let armed = false;
  process.once('message', (message) => {
    if (message !== 'install') return;
    armed = true;
    process.send?.('ready');
  });
  process.once('disconnect', () => {
    if (armed)
      void replacePortable(stage, target).catch(() => {
        process.exitCode = 1;
      });
  });
}
