// Bundles the main process, preloads and renderer into dist-app/.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { chatPage } from './chat-page.mjs';
import { writeSoftwareNotices } from './software-notices.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist-app');
const dev = process.argv.includes('--dev');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const common = {
  bundle: true,
  metafile: true,
  sourcemap: dev ? 'inline' : false,
  minify: false,
  legalComments: 'none',
  logLevel: 'warning',
  define: { 'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production') },
};

const bundles = await Promise.all([
  build({
    ...common,
    entryPoints: {
      main: join(root, 'src/main/main.ts'),
      'portable-worker': join(root, 'src/main/portable-worker.ts'),
    },
    outdir: out,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    external: ['electron', 'bufferutil', 'utf-8-validate'],
  }),
  build({
    ...common,
    entryPoints: {
      preload: join(root, 'src/preload/preload.ts'),
      'cookie-preload': join(root, 'src/preload/cookie-preload.ts'),
      'phone-login-preload': join(root, 'src/preload/phone-login-preload.ts'),
    },
    outdir: out,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    external: ['electron'],
  }),
  build({
    ...common,
    entryPoints: [join(root, 'src/renderer/main.ts')],
    outfile: join(out, 'renderer/app.js'),
    platform: 'browser',
    target: 'chrome120',
    format: 'iife',
  }),
]);

writeFileSync(join(out, 'renderer/index.html'), chatPage(root));
cpSync(join(root, 'src/renderer/styles'), join(out, 'renderer/styles'), { recursive: true });
cpSync(join(root, 'src/main/pages'), join(out, 'pages'), { recursive: true });
cpSync(join(root, 'src/shared/x-embed'), join(out, 'pages'), { recursive: true });
// build/icon.png is the single source of the app icon (window, tray, notifications).
cpSync(join(root, 'build/icon.png'), join(out, 'icon.png'));
mkdirSync(join(out, 'renderer/assets'), { recursive: true });
cpSync(join(root, 'build/icon.png'), join(out, 'renderer/assets/icon.png'));

writeSoftwareNotices(root, join(out, 'renderer'), 'desktop', bundles);
console.log('built dist-app/');
