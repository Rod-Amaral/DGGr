'use strict';

// Builds the app icon from the artwork in build/icon-source.png (transparent
// PNG): trims the empty margin, centres it on a square canvas with a little
// padding and writes build/icon.png at 1024x1024. That file is the single
// source for the window, tray, notification and installer icons.
//
// Runs under Electron for its image decoder/resizer, so no image library is
// needed:  npm run icon   (= electron scripts/make-icon.js)

const fs = require('node:fs');
const path = require('node:path');
const { app, nativeImage } = require('electron');

const SIZE = 1024;
const PADDING = 0.04; // of the canvas, on each side
const root = path.join(__dirname, '..');
const src = path.join(root, 'build', 'icon-source.png');
const out = path.join(root, 'build', 'icon.png');

function main() {
  const img = nativeImage.createFromPath(src);
  if (img.isEmpty()) throw new Error(`could not read ${src}`);
  const { width, height } = img.getSize();
  const bmp = img.toBitmap();

  // Bounding box of the visible pixels.
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (bmp[(y * width + x) * 4 + 3] < 8) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) throw new Error('the source image is fully transparent');
  const cropped = img.crop({ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 });

  // Fit the artwork into the padded square, keeping its aspect ratio.
  const inner = Math.round(SIZE * (1 - 2 * PADDING));
  const scale = inner / Math.max(x1 - x0 + 1, y1 - y0 + 1);
  const w = Math.round((x1 - x0 + 1) * scale);
  const h = Math.round((y1 - y0 + 1) * scale);
  const art = cropped.resize({ width: w, height: h, quality: 'best' }).toBitmap();

  const canvas = Buffer.alloc(SIZE * SIZE * 4); // transparent
  const ox = Math.floor((SIZE - w) / 2);
  const oy = Math.floor((SIZE - h) / 2);
  for (let y = 0; y < h; y += 1) {
    art.copy(canvas, ((oy + y) * SIZE + ox) * 4, y * w * 4, (y + 1) * w * 4);
  }
  const png = nativeImage.createFromBitmap(canvas, { width: SIZE, height: SIZE }).toPNG();
  fs.writeFileSync(out, png);
  console.log(
    `wrote ${path.relative(root, out)} (${SIZE}x${SIZE}, ${png.length} bytes) from ${path.relative(root, src)}`,
  );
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
