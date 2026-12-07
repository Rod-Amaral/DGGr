// Builds the Android web bundle into dist-android/ (Capacitor's webDir): the
// regular chat client with the Android bridge (src/android/main.ts), the app
// stylesheet plus the phone layout, and an index.html adjusted for phones.
// Then `npx cap sync android` copies it into the Android project.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { chatPage } from './chat-page.mjs';
import { writeSoftwareNotices } from './software-notices.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist-android');
const dev = process.argv.includes('--dev');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const bundle = await build({
  metafile: true,
  entryPoints: [join(root, 'src/android/main.ts')],
  outfile: join(out, 'app.js'),
  bundle: true,
  platform: 'browser',
  target: 'chrome120',
  format: 'iife',
  sourcemap: dev ? 'inline' : false,
  minify: !dev,
  legalComments: 'none',
  logLevel: 'warning',
  define: {
    'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production'),
    __DGGR_YOUTUBE_CHAT__: 'false',
  },
});

cpSync(join(root, 'src/renderer/styles'), join(out, 'styles'), { recursive: true });
cpSync(join(root, 'src/android/android.css'), join(out, 'styles/android.css'));
mkdirSync(join(out, 'assets'), { recursive: true });
cpSync(join(root, 'build/icon.png'), join(out, 'assets/icon.png'));

// Same page and CSP as the desktop renderer, with phone viewport settings:
// edge-to-edge (safe-area insets) and resizing when the keyboard opens.
let html = chatPage(root);
const viewport = '<meta name="viewport" content="width=device-width, initial-scale=1" />';
if (!html.includes(viewport)) throw new Error('index.html viewport tag changed; update build-android.mjs');
html = html.replace(
  viewport,
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" />',
);
const appCss = '<link rel="stylesheet" href="styles/app.css" data-app-css />';
if (!html.includes(appCss)) throw new Error('index.html stylesheet tag changed; update build-android.mjs');
html = html.replace(appCss, `${appCss}\n    <link rel="stylesheet" href="styles/android.css" />`);
writeFileSync(join(out, 'index.html'), html);

writeSoftwareNotices(root, out, 'android', [bundle]);
console.log('built dist-android/');
