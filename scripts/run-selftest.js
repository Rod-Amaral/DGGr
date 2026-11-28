'use strict';

// Launches the built app (dist-app/) in self-test mode with a throwaway profile.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const electron = require('electron');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dgg-selftest-profile-'));
const out = process.argv[2] || path.join(os.tmpdir(), 'dgg-selftest');

const child = spawn(electron, [path.join(__dirname, '..')], {
  stdio: 'inherit',
  env: { ...process.env, DGG_SELFTEST: '1', DGG_SELFTEST_PROFILE: profile, DGG_SELFTEST_OUT: out },
});
child.on('exit', (code) => {
  try {
    fs.rmSync(profile, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  process.exit(code ?? 1);
});
