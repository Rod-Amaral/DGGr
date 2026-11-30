'use strict';

// Builds the Microsoft Store (MSIX) tile and taskbar images in build/appx/ from build/icon.png.
// electron-builder packs every file in that folder and, because scaled variants are present, builds
// resources.pri so Windows picks the right size. Without them it would ship its own sample logos.
//
// Runs under Electron for its image resizer:  npm run icons:appx  (= electron scripts/make-appx-assets.js)

const fs = require('node:fs');
const path = require('node:path');
const { app, nativeImage } = require('electron');

const root = path.join(__dirname, '..');
const src = path.join(root, 'build', 'icon.png');
const outDir = path.join(root, 'build', 'appx');

// [name, width, height, share of the shorter side the icon fills]. Tiles get the margin Windows' tile
// guidelines ask for; the taskbar/Start list icons (Square44x44, targetsize) use nearly the full square.
const LOGOS = [
  ['StoreLogo', 50, 50, 1],
  ['Square44x44Logo', 44, 44, 1],
  ['Square150x150Logo', 150, 150, 0.66],
  ['Wide310x150Logo', 310, 150, 0.66],
];
const SCALES = [100, 125, 150, 200, 400];
const TARGET_SIZES = [16, 24, 32, 48, 256];

function render(icon, width, height, fill) {
  const side = Math.round(Math.min(width, height) * fill);
  const art = icon.resize({ width: side, height: side, quality: 'best' }).toBitmap();
  const canvas = Buffer.alloc(width * height * 4); // transparent
  const ox = Math.floor((width - side) / 2);
  const oy = Math.floor((height - side) / 2);
  for (let y = 0; y < side; y += 1) {
    art.copy(canvas, ((oy + y) * width + ox) * 4, y * side * 4, (y + 1) * side * 4);
  }
  return nativeImage.createFromBitmap(canvas, { width, height }).toPNG();
}

function main() {
  const icon = nativeImage.createFromPath(src);
  if (icon.isEmpty()) throw new Error(`could not read ${src}`);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const write = (name, png) => fs.writeFileSync(path.join(outDir, name), png);
  for (const [name, w, h, fill] of LOGOS) {
    for (const scale of SCALES) {
      write(
        `${name}.scale-${scale}.png`,
        render(icon, Math.round((w * scale) / 100), Math.round((h * scale) / 100), fill),
      );
    }
  }
  // Taskbar, Start list and Alt+Tab icons. "unplated" draws them without the accent-coloured plate.
  for (const size of TARGET_SIZES) {
    const png = render(icon, size, size, 1);
    write(`Square44x44Logo.targetsize-${size}.png`, png);
    write(`Square44x44Logo.targetsize-${size}_altform-unplated.png`, png);
    write(`Square44x44Logo.targetsize-${size}_altform-lightunplated.png`, png);
  }
  console.log(`wrote ${fs.readdirSync(outDir).length} images to ${path.relative(root, outDir)}`);
}

app.whenReady().then(() => {
  try {
    main();
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  }
  app.quit();
});
