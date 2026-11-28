// Removes build output. Release files in dist/ are kept unless --all is passed.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const all = process.argv.includes('--all');
const skipped = [];

function remove(path) {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch (err) {
    // On Windows a running copy of the app locks its folder (e.g. dist/win-unpacked).
    if (err.code === 'EPERM' || err.code === 'EBUSY') skipped.push(path);
    else throw err;
  }
}

remove(join(root, 'dist-app'));
const dist = join(root, 'dist');
if (existsSync(dist)) {
  for (const name of readdirSync(dist)) {
    const intermediate = /-unpacked$|^\.icon-|^builder-(debug|effective-config)\./.test(name);
    if (all || intermediate) remove(join(dist, name));
  }
}

console.log(all ? 'removed dist-app/ and dist/' : 'removed dist-app/ and intermediate files in dist/');
if (skipped.length) {
  console.warn(`skipped (in use; close DGG Chat and run again):\n  ${skipped.join('\n  ')}`);
}
