import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { renderPolicyDocument } from '../src/renderer/ui/policy-document';

it('bundles legal text without interpreting raw HTML or loading remote resources', async () => {
  const { chatPage } = await import(new URL('../scripts/chat-page.mjs', import.meta.url).href);
  const root = mkdtempSync(join(tmpdir(), 'dggr-about-'));
  try {
    mkdirSync(join(root, 'src/renderer'), { recursive: true });
    writeFileSync(join(root, 'src/renderer/index.html'), '<body><!-- bundled legal documents --></body>');
    const marker = '<!-- dggr-published-policy -->';
    const raw = '\n# Privacy\n\n' + marker + '\n\n</textarea></template><img src="https://example.com/image.png">&lt;';
    writeFileSync(join(root, 'PRIVACY.md'), raw + '\n\n[External terms](https://www.youtube.com/t/terms)');
    writeFileSync(
      join(root, 'TERMS.md'),
      '# Terms\n\n[YouTube terms](https://www.youtube.com/t/terms)\n\n[Other site](https://example.com/)\n\n![Image](https://example.com/image.png)',
    );
    const html = chatPage(root);
    expect(html).toContain('<template id="dggr-privacy"><h1>Privacy</h1>');
    expect(html).toContain('&lt;/template&gt;');
    expect(html).toContain('<template id="dggr-terms"><h1>Terms</h1>');
    expect(html.match(/<a [^>]+>/g)).toEqual(['<a href="https://www.youtube.com/t/terms">']);
    expect(html).not.toContain('<img');
    const templateText = html.match(/<template id="dggr-privacy">([\s\S]*?)<\/template>/)?.[1];
    expect(templateText).not.toContain('dggr-published-policy');
    expect(html).toContain('<textarea id="dggr-privacy-source" hidden readonly>\n\n# Privacy');
    expect(html).toContain('&lt;!-- dggr-published-policy --&gt;');
    expect(html).toContain('&lt;/textarea&gt;&lt;/template&gt;&lt;img src="https://example.com/image.png"&gt;&amp;lt;');
    expect(html).toContain('<template id="dggr-markdown-notices">');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('renders published Markdown as text nodes and semantic elements, with the YouTube link only in Terms', () => {
  const edges: string[] = [];
  const attributes: [string, string, string][] = [];
  const text: string[] = [];
  const node = (tag: string) => ({
    tag,
    appendChild(child: { tag: string }) {
      edges.push(tag + '/' + child.tag);
    },
    setAttribute(name: string, value: string) {
      attributes.push([tag, name, value]);
    },
  });
  vi.stubGlobal('document', {
    createElement: node,
    createDocumentFragment: () => node('fragment'),
    createTextNode(value: string) {
      text.push(value);
      return node('#text');
    },
  });
  try {
    const source = [
      '# Policy',
      '',
      '<!-- dggr-published-policy -->',
      '',
      '## Details',
      '',
      '- **Important** and `literal`.',
      '',
      '| Service | Purpose |',
      '| --- | --- |',
      '| DGGr | Chat |',
      '',
      '<iframe src="https://example.com/"></iframe>',
      '',
      '![Remote](https://example.com/image.png)',
      '',
      '[YouTube terms](https://www.youtube.com/t/terms) and [other](https://example.com/)',
    ].join('\n');
    renderPolicyDocument('terms', source);
    expect(edges).toEqual(
      expect.arrayContaining([
        'fragment/h1',
        'fragment/h2',
        'ul/li',
        'li/strong',
        'li/code',
        'table/thead',
        'table/tbody',
        'thead/tr',
        'tr/th',
        'tr/td',
      ]),
    );
    expect(attributes).toEqual([['a', 'href', 'https://www.youtube.com/t/terms']]);
    expect(text.join('')).toContain('<iframe src="https://example.com/"></iframe>');
    expect(text.join('')).not.toContain('dggr-published-policy');
    expect(edges.some((edge) => edge.endsWith('/img') || edge.endsWith('/iframe'))).toBe(false);
    attributes.length = 0;
    edges.length = 0;
    renderPolicyDocument('privacy', source);
    expect(edges).not.toContain('p/a');
    expect(attributes).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});
