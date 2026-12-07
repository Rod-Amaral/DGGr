// Bundle the repository's legal documents at build time so About works offline.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import MarkdownIt from 'markdown-it';

function escapeText(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\r', '&#13;');
}

// The renderer includes markdown-it and these runtime dependencies in the desktop and Android bundles.
function parserNotices() {
  const files = [
    'markdown-it/LICENSE',
    'mdurl/LICENSE',
    'uc.micro/LICENSE.txt',
    'entities/LICENSE',
    'linkify-it/LICENSE',
    'punycode.js/LICENSE-MIT.txt',
  ];
  const notices = files.map((name) => {
    const license = readFileSync(join(import.meta.dirname, '..', 'node_modules', name), 'utf8');
    return name + '\n' + license;
  });
  return `<template id="dggr-markdown-notices"><pre>${escapeText(notices.join('\n\n'))}</pre></template>`;
}

export function chatPage(root) {
  const page = readFileSync(join(root, 'src/renderer/index.html'), 'utf8');
  const templates = [
    ['dggr-terms', 'TERMS.md'],
    ['dggr-privacy', 'PRIVACY.md'],
  ].map(([id, name]) => {
    const md = new MarkdownIt({ html: false, linkify: false }).disable(['image', 'autolink']);
    md.validateLink = (url) => id === 'dggr-terms' && url === 'https://www.youtube.com/t/terms';
    const source = readFileSync(join(root, name), 'utf8');
    const visible = source.replace(/^<!-- dggr-published-policy -->\r?$/gm, '');
    // The HTML parser drops the first LF after <textarea>. Supply it separately to preserve a leading LF in source.
    return `<template id="${id}">${md.render(visible)}</template>\n<textarea id="${id}-source" hidden readonly>\n${escapeText(source)}</textarea>`;
  });
  const marker = '<!-- bundled legal documents -->';
  if (!page.includes(marker)) throw new Error('Legal document placeholder missing from chat page');
  return page.replace(marker, () => [...templates, parserNotices()].join('\n'));
}
