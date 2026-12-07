// esbuild knows which npm packages contributed bytes to each shipped bundle.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const read = (file) => readFileSync(file, 'utf8');
const noticeFile = /^(?:licen[cs]e|copying|notice|copyright)(?:$|[.-])/i;

function bundledPackages(root, builds) {
  const dirs = new Set();
  for (const build of builds) {
    for (const output of Object.values(build.metafile.outputs)) {
      for (const [file, input] of Object.entries(output.inputs)) {
        if (!file.split('/').includes('node_modules') || !input.bytesInOutput) continue;
        const end = file.lastIndexOf('node_modules/') + 'node_modules/'.length;
        const parts = file.slice(end).split('/');
        const name = parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
        dirs.add(resolve(root, file.slice(0, end) + name));
      }
    }
  }
  return dirs;
}

/** Preserve Chromium's supplied licenses and their association with each component. */
function chromiumNotices(html) {
  const decode = (value) =>
    value.replace(/&(amp|quot|lt|gt|#39);/g, (_, key) => ({ amp: '&', quot: '"', lt: '<', gt: '>', '#39': "'" })[key]);
  const entries = Array.from(
    html.matchAll(/<span class="title">([^<]+)<\/span>[\s\S]*?<pre>([\s\S]*?)<\/pre>/g),
    ([, name, license]) => ['Chromium / ' + decode(name), decode(license)],
  );
  if (!entries.length || entries.length !== html.split('<pre>').length - 1) {
    throw new Error('Review the new Electron Chromium credits format before packaging');
  }
  return entries;
}

export function writeSoftwareNotices(root, out, platform, builds) {
  const entries = [['DGGr and destiny.gg chat-gui', read(join(root, 'LICENSE.md'))]];
  const dirs = bundledPackages(root, builds);
  if (platform === 'android') {
    // The Capacitor Java library and native bridge are included by Gradle outside esbuild.
    dirs.add(join(root, 'node_modules/@capacitor/android'));
    dirs.add(join(root, 'node_modules/@capacitor/core'));
  }
  for (const dir of [...dirs].sort()) {
    const pkg = JSON.parse(read(join(dir, 'package.json')));
    const notices = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && noticeFile.test(entry.name))
      .map((entry) => read(join(dir, entry.name)));
    if (pkg.name === 'qrcode-generator') {
      // The published npm package contains the copyright, but omits the repository's MIT text.
      notices.push(read(join(root, 'build/notices/qrcode-generator-LICENSE.txt')));
      notices.push(read(join(dir, 'dist/qrcode.mjs')).split(/\r?\n/).slice(0, 16).join('\n'));
    }
    if (!notices.length) throw new Error('Missing redistribution notice for ' + pkg.name);
    entries.push([pkg.name + ' ' + pkg.version, notices.join('\n\n')]);
  }
  if (platform === 'desktop') {
    const electron = join(root, 'node_modules/electron');
    const version = JSON.parse(read(join(electron, 'package.json'))).version;
    entries.push(['Electron ' + version, read(join(electron, 'LICENSE'))]);
    // electron-builder also keeps the original runtime LICENSE and LICENSES.chromium.html beside the executable.
    entries.push(...chromiumNotices(read(join(electron, 'dist/LICENSES.chromium.html'))));
  }
  // An external, same-origin local script lets both platforms load the notices on demand under connect-src 'none'.
  writeFileSync(
    join(out, 'software-notices.js'),
    'document.currentScript.dispatchEvent(new CustomEvent("notices",{detail:' + JSON.stringify(entries) + '}));\n',
  );
}
