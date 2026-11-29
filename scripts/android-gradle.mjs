// Runs the Android project's Gradle wrapper with a JDK it supports.
// Gradle needs JDK 17–25; system Java may be newer, so prefer Android Studio's
// bundled runtime (JAVA_HOME wins if set). Usage: node scripts/android-gradle.mjs assembleDebug
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const androidDir = join(root, 'android');
const env = { ...process.env };

if (!env.JAVA_HOME) {
  const candidates = [
    'C:\\Program Files\\Android\\Android Studio\\jbr',
    '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
    '/opt/android-studio/jbr',
  ];
  const jbr = candidates.find((p) => existsSync(p));
  if (jbr) env.JAVA_HOME = jbr;
}
if (!env.ANDROID_HOME && process.platform === 'win32' && env.LOCALAPPDATA) {
  const sdk = join(env.LOCALAPPDATA, 'Android', 'Sdk');
  if (existsSync(sdk)) env.ANDROID_HOME = sdk;
}

const gradlew = join(androidDir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
const result = spawnSync(
  process.platform === 'win32' ? `"${gradlew}"` : gradlew,
  [...process.argv.slice(2), '--console=plain'],
  {
    cwd: androidDir,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  },
);
process.exit(result.status ?? 1);
