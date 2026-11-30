// Builds the Microsoft Store package (dist/DGGr-<version>-store-x64.appx). Run on Windows: npm run dist:store
//
// electron-builder's bundled 2019 makeappx.exe no longer starts on current Windows 11, and the newer Windows Kits
// bundle it downloads lands in a cache folder named "win-codesign@1.1.0". Windows can't resolve makeappx's
// side-by-side DLL manifests from a path containing "@", so the tool fails with "spawn UNKNOWN". We let
// electron-builder download and verify that bundle, copy the x64 tools to a plain folder, and point
// ELECTRON_BUILDER_WINDOWS_KITS_PATH at it.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const WIN_CODESIGN = '1.1.0';

if (process.platform !== 'win32') {
  console.error('The Microsoft Store package is built on Windows.');
  process.exit(1);
}

const { getWindowsKitsBundle } = require('app-builder-lib/out/toolsets/windows');
const { Arch } = require('builder-util');
const { kit } = await getWindowsKitsBundle({ winCodeSign: WIN_CODESIGN, arch: Arch.x64 });

const plainKit = path.join(os.tmpdir(), `dggr-windows-kits-${WIN_CODESIGN}`, 'x64');
fs.rmSync(plainKit, { recursive: true, force: true });
fs.cpSync(kit, plainKit, { recursive: true });

const builder = path.join(path.dirname(require.resolve('electron-builder/package.json')), 'cli.js');
const result = spawnSync(
  process.execPath,
  [builder, '--win', 'appx', '--x64', `-c.toolsets.winCodeSign=${WIN_CODESIGN}`, ...process.argv.slice(2)],
  { stdio: 'inherit', env: { ...process.env, ELECTRON_BUILDER_WINDOWS_KITS_PATH: plainKit } },
);
process.exit(result.status ?? 1);
