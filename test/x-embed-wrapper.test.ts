import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const wrapper = readFileSync(join(__dirname, '../src/shared/x-embed/x-embed.js'), 'utf8');

function load(id: string) {
  const elements = { post: {}, status: { hidden: false, textContent: '' }, open: { hidden: true, href: '' } };
  const loader = { src: '', onload: () => {}, onerror: () => {} };
  const append = vi.fn();
  const createTweet = vi.fn().mockResolvedValue({});
  let ready: Promise<void> | undefined;
  const timer = vi.fn();
  runInNewContext(wrapper, {
    document: {
      getElementById: (key: keyof typeof elements) => elements[key],
      createElement: () => loader,
      head: { append },
    },
    location: { hash: '#' + id },
    window: {
      twttr: {
        ready: (fn: (api: unknown) => Promise<void>) => {
          ready = fn({ widgets: { createTweet } });
        },
      },
    },
    matchMedia: () => ({ matches: true }),
    setTimeout: timer,
    clearTimeout: vi.fn(),
  });
  return {
    elements,
    loader,
    append,
    createTweet,
    timer,
    render: async () => {
      loader.onload();
      await ready;
    },
  };
}

describe('shared official X post wrapper', () => {
  it('rejects anything except a decimal post ID before contacting X', () => {
    for (const id of ['', '1?extra=xx', 'a', '9'.repeat(21), 'https://x.com/1']) {
      const fixture = load(id);
      expect(fixture.append).not.toHaveBeenCalled();
      expect(fixture.elements.open.hidden).toBe(true);
    }
  });

  it('uses the official widget with visitor tracking opt-out and an exact string ID', async () => {
    const id = '9876543210123456789';
    const fixture = load(id);
    expect(fixture.loader.src).toBe('https://platform.twitter.com/widgets.js');
    expect(fixture.append).toHaveBeenCalledWith(fixture.loader);
    await fixture.render();
    expect(fixture.createTweet).toHaveBeenCalledWith(id, fixture.elements.post, { theme: 'dark', dnt: true });
    expect(fixture.elements.open).toEqual({ href: 'https://x.com/i/status/' + id, hidden: false });
    expect(fixture.elements.status.hidden).toBe(true);
  });

  it('keeps the canonical post link accessible on loader failure, timeout and missing posts', async () => {
    const fixture = load('123');
    fixture.loader.onerror();
    expect(fixture.elements.status.textContent).toContain('couldn’t be displayed');
    fixture.timer.mock.calls[0]![0]();
    fixture.createTweet.mockResolvedValue(undefined);
    await fixture.render();
    expect(fixture.elements.status.hidden).toBe(false);
    expect(fixture.elements.open.href).toBe('https://x.com/i/status/123');
  });
});
