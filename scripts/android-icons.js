'use strict';

// Builds the Android launcher icons and splash from build/icon.png (the same
// artwork as the desktop icon). Runs under Electron for its image resizer:
//   npm run android:icons   (= electron scripts/android-icons.js)
//
// - mipmap-*/ic_launcher_foreground.png: adaptive-icon foreground (108dp), with
//   the art inside the 66dp safe zone so any launcher mask keeps it whole;
// - mipmap-*/ic_launcher(.png|_round.png): legacy icons (Android 7), the art on
//   a dark square / circle;
// - drawable/splash.png: the art centred on the app background.
// The background colour lives in res/values/ic_launcher_background.xml.

const fs = require('node:fs');
const path = require('node:path');
const { app, nativeImage } = require('electron');

const root = path.join(__dirname, '..');
const res = path.join(root, 'android', 'app', 'src', 'main', 'res');
const BG = [0x17, 0x18, 0x1b]; // --bg-raised in app.css
const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

/** The art scaled to `inner` px, centred on a size x size canvas (BGRA, premultiplied). */
function artOn(art, size, inner, background, shape) {
  const scaled = art.resize({ width: inner, height: inner, quality: 'best' }).toBitmap();
  const out = Buffer.alloc(size * size * 4);
  const off = Math.floor((size - inner) / 2);
  const r = size / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = (y * size + x) * 4;
      let inside = true;
      if (shape === 'circle') inside = Math.hypot(x + 0.5 - r, y + 0.5 - r) <= r;
      if (shape === 'rounded') {
        const k = size * 0.18;
        const cx = Math.min(Math.max(x + 0.5, k), size - k);
        const cy = Math.min(Math.max(y + 0.5, k), size - k);
        inside = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= k;
      }
      if (background && inside) {
        out[i] = background[2];
        out[i + 1] = background[1];
        out[i + 2] = background[0];
        out[i + 3] = 255;
      }
      const ax = x - off;
      const ay = y - off;
      if (!inside || ax < 0 || ay < 0 || ax >= inner || ay >= inner) continue;
      const j = (ay * inner + ax) * 4;
      const a = scaled[j + 3] / 255;
      for (let c = 0; c < 3; c += 1) out[i + c] = Math.round(scaled[j + c] + out[i + c] * (1 - a));
      out[i + 3] = Math.round(scaled[j + 3] + out[i + 3] * (1 - a));
    }
  }
  return nativeImage.createFromBitmap(out, { width: size, height: size }).toPNG();
}

function write(rel, png) {
  const file = path.join(res, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, png);
}

function main() {
  const art = nativeImage.createFromPath(path.join(root, 'build', 'icon.png'));
  if (art.isEmpty()) throw new Error('build/icon.png is missing (npm run icon)');
  for (const [name, d] of Object.entries(DENSITIES)) {
    const fg = Math.round(108 * d);
    write(`mipmap-${name}/ic_launcher_foreground.png`, artOn(art, fg, Math.round(66 * d), null, 'square'));
    const legacy = Math.round(48 * d);
    const inner = Math.round(legacy * 0.86);
    write(`mipmap-${name}/ic_launcher.png`, artOn(art, legacy, inner, BG, 'rounded'));
    write(`mipmap-${name}/ic_launcher_round.png`, artOn(art, legacy, inner, BG, 'circle'));
  }
  write('drawable/splash.png', artOn(art, 1024, 384, BG, 'square'));
  console.log('wrote Android launcher icons and splash from build/icon.png');
}

app.whenReady().then(() => {
  try {
    main();
    app.exit(0);
  } catch (err) {
    console.error(err);
    app.exit(1);
  }
});
