import { afterEach, describe, expect, it, vi } from 'vitest';
import { InputHistory } from '../src/renderer/ui/input';

function startHistory(value: string, entries: string[], caret = value.length) {
  vi.stubGlobal('window', { localStorage: { getItem: () => JSON.stringify(entries) } });
  const input = {
    value,
    selectionStart: caret,
    selectionEnd: caret,
    setSelectionRange(start: number, end: number) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
  };
  const history = new InputHistory(input as HTMLTextAreaElement);
  const press = (key: string) => history.onKey({ key } as KeyboardEvent);
  return { input, press };
}

afterEach(() => vi.unstubAllGlobals());

describe('drafts and input history', () => {
  it('keeps the oldest entry visible under repeated Up and restores the draft after browsing Down', () => {
    const { input, press } = startHistory('unsent draft', ['older', 'newer']);
    for (let i = 0; i < 5; i += 1) {
      expect(press('ArrowUp')).toBe(true);
      expect(input.value).toBe('newer');
      expect(press('ArrowUp')).toBe(true);
      expect(input.value).toBe('older');
      expect(press('ArrowUp')).toBe(true);
      expect(input.value).toBe('older');
      expect(press('ArrowDown')).toBe(true);
      expect(input.value).toBe('newer');
      expect(press('ArrowDown')).toBe(true);
      expect(input.value).toBe('unsent draft');
    }
  });

  it('leaves arrow keys available in a multiline draft and restores the original caret on returning', () => {
    const draft = 'first line\nfinal line';
    const { input, press } = startHistory(draft, ['remember this']);
    expect(press('ArrowUp')).toBe(false);
    expect(input.value).toBe(draft);

    input.setSelectionRange(3, 3);
    expect(press('ArrowDown')).toBe(false);
    expect(press('ArrowUp')).toBe(true);
    expect(input.value).toBe('remember this');
    expect(press('ArrowDown')).toBe(true);
    expect(input.value).toBe(draft);
    expect(input.selectionStart).toBe(3);
    expect(input.selectionEnd).toBe(3);
  });

  it('leaves Up and Down available when there is no history', () => {
    const { input, press } = startHistory('still drafting', []);
    expect(press('ArrowUp')).toBe(false);
    expect(press('ArrowDown')).toBe(false);
    expect(input.value).toBe('still drafting');
  });
});
