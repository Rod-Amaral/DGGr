import MarkdownIt, { type Token } from 'markdown-it';
import type { PolicyKind } from '../core/policy-updates';
import { h, safeHref } from './dom';

export const YOUTUBE_TERMS_URL = 'https://www.youtube.com/t/terms';

function parser(kind: PolicyKind) {
  const md = new MarkdownIt({ html: false, linkify: false }).disable(['image', 'autolink']);
  md.validateLink = (url) => kind === 'terms' && url === YOUTUBE_TERMS_URL;
  return md;
}

const parsers = { terms: parser('terms'), privacy: parser('privacy') };

// Only these Markdown containers become elements. Token attributes are never copied.
const containers = [
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'strong',
  'em',
  's',
] as const;
type Container = (typeof containers)[number];
const allowedTags = new Set<string>(containers);

function appendTokens(root: HTMLElement | DocumentFragment, tokens: Token[], kind: PolicyKind): void {
  const stack = [root];
  for (const token of tokens) {
    if (token.hidden) continue; // Markdown omits the paragraph wrapper in a tight list.
    const parent = stack[stack.length - 1]!;
    if (token.nesting === -1) {
      stack.pop();
    } else if (token.nesting === 1) {
      let el: HTMLElement | undefined;
      if (allowedTags.has(token.tag)) {
        el = h(token.tag as Container);
        const start = token.attrGet('start');
        if (token.tag === 'ol' && start !== null) el.setAttribute('start', String(start));
      } else if (token.type === 'link_open' && kind === 'terms') {
        const url = safeHref(String(token.attrGet('href') ?? ''));
        if (url === YOUTUBE_TERMS_URL) el = h('a', { href: url });
      }
      if (el) parent.appendChild(el);
      stack.push(el ?? parent);
    } else if (token.children) {
      appendTokens(parent, token.children, kind);
    } else if (token.type === 'code_inline') {
      parent.appendChild(h('code', null, token.content));
    } else if (token.type === 'fence' || token.type === 'code_block') {
      parent.appendChild(h('pre', null, h('code', null, token.content)));
    } else if (token.type === 'hardbreak' || token.type === 'hr') {
      parent.appendChild(h(token.type === 'hr' ? 'hr' : 'br'));
    } else {
      parent.appendChild(document.createTextNode(token.type === 'softbreak' ? '\n' : token.content));
    }
  }
}

/** Published source is untrusted. Construct the reader from Markdown tokens and text nodes. */
export function renderPolicyDocument(kind: PolicyKind, source: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const visible = source.replace(/^<!-- dggr-published-policy -->\r?$/gm, '');
  appendTokens(fragment, parsers[kind].parse(visible, {}), kind);
  return fragment;
}
