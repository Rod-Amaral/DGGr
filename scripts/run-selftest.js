'use strict';

// Launches the built app (dist-app/) in self-test mode with throwaway profiles:
//   1. startup with the last windows maximized and the --hidden flag;
//   2. overlapping paste/drop uploads against a simulated host;
//   3. the full end-to-end test (fresh profile);
//   4. a restart test: launches sharing one profile, checking that saved
//      logins, preferences and skins survive (see restartPhase in scripts/selftest.cjs).
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const electron = require('electron');

const out = process.argv[2] || path.join(os.tmpdir(), 'dgg-selftest');

function launch(profile, phase, args = []) {
  return new Promise((resolve) => {
    const child = spawn(
      electron,
      [
        path.join(__dirname, '..'),
        '--host-resolver-rules=MAP catbox.moe ~NOTFOUND, MAP *.catbox.moe ~NOTFOUND',
        ...args,
      ],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          DGG_SELFTEST: '1',
          DGG_SELFTEST_PROFILE: profile,
          DGG_SELFTEST_OUT: out,
          DGG_SELFTEST_PHASE: phase,
        },
      },
    );
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

function cleanup(profile) {
  try {
    fs.rmSync(profile, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

(async () => {
  const hiddenProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'dgg-selftest-hidden-'));
  const maximized = { bounds: { width: 440, height: 600 }, maximized: true };
  fs.writeFileSync(
    path.join(hiddenProfile, 'window-settings.json'),
    JSON.stringify({ ...maximized, extraWindows: [maximized] }),
  );
  const hidden = await launch(hiddenProfile, 'startup-hidden', ['--hidden']);
  cleanup(hiddenProfile);

  const overlapProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'dgg-selftest-overlap-'));
  const overlap = await launch(overlapProfile, 'upload-overlap');
  cleanup(overlapProfile);

  const fullProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'dgg-selftest-profile-'));
  // Exercise startup recovery using a throwaway profile with invalid saved window settings.
  fs.writeFileSync(
    path.join(fullProfile, 'window-settings.json'),
    JSON.stringify({ bounds: null, zoomFactor: '1.2', closeToTray: 'false' }),
  );
  const full = await launch(fullProfile, 'full');
  cleanup(fullProfile);

  const restartProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'dgg-selftest-restart-'));
  const first = await launch(restartProfile, 'restart-1');
  const second = first === 0 ? await launch(restartProfile, 'restart-2') : 1;
  const third = second === 0 ? await launch(restartProfile, 'restart-3') : 1;
  cleanup(restartProfile);

  console.log(hidden === 0 ? 'hidden startup test passed' : `hidden startup test: exit code ${hidden}`);
  console.log(overlap === 0 ? 'upload overlap test passed' : `upload overlap test: exit code ${overlap}`);
  const restart = first === 0 && second === 0 && third === 0;
  console.log(restart ? 'restart test passed' : `restart test: phase exit codes ${first}/${second}/${third}`);
  const ok = hidden === 0 && overlap === 0 && full === 0 && restart;
  process.exit(ok ? 0 : 1);
})();
