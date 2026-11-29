import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PORTABLE_FAILURE_ARG, replacePortable } from '../src/main/portable-worker';

let directory: string;
afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function portableFiles() {
  directory = await mkdtemp(join(tmpdir(), 'dggr-test-portable-'));
  const target = join(directory, 'My DGGr.exe');
  const stage = await mkdtemp(join(directory, '.dggr-portable-'));
  await writeFile(target, 'original');
  await writeFile(join(stage, 'previous.exe'), 'original');
  await writeFile(join(stage, 'new.exe'), 'updated');
  return { stage, target };
}

it('keeps the original portable filename and relaunches it after replacement', async () => {
  const { stage, target } = await portableFiles();
  const start = vi.fn(async () => {});
  await replacePortable(stage, target, start);
  expect(await readFile(target, 'utf8')).toBe('updated');
  expect(start).toHaveBeenCalledWith(target, []);
  await expect(readFile(join(stage, 'previous.exe'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('restores and reopens the previous executable if the new one cannot start', async () => {
  const { stage, target } = await portableFiles();
  const start = vi.fn(async () => {}).mockRejectedValueOnce(new Error('launch refused'));
  await replacePortable(stage, target, start);
  expect(await readFile(target, 'utf8')).toBe('original');
  expect(start).toHaveBeenLastCalledWith(target, [PORTABLE_FAILURE_ARG]);
});
