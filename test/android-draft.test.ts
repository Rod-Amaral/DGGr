import { describe, expect, it } from 'vitest';
import { draftToKeep, draftToRestore, MAX_DRAFT_CHARS } from '../src/android/draft';

describe('Android: the unsent message while the app is away', () => {
  it('keeps what was typed, as typed', () => {
    expect(draftToKeep('half a thought ')).toBe('half a thought ');
    expect(draftToKeep('line one\nline two')).toBe('line one\nline two');
  });

  it('keeps nothing for an empty or blank input (deletes any stored copy)', () => {
    expect(draftToKeep('')).toBe('');
    expect(draftToKeep('  \n ')).toBe('');
  });

  it('keeps nothing too long to be a message', () => {
    expect(draftToKeep('x'.repeat(MAX_DRAFT_CHARS))).toBe('x'.repeat(MAX_DRAFT_CHARS));
    expect(draftToKeep('x'.repeat(MAX_DRAFT_CHARS + 1))).toBe('');
  });

  it('puts the saved message back into an empty input', () => {
    expect(draftToRestore('', 'half a thought')).toBe('half a thought');
  });

  it('never overwrites something already in the input', () => {
    expect(draftToRestore('typed since', 'half a thought')).toBeNull();
  });

  it('does nothing without a saved message', () => {
    expect(draftToRestore('', '')).toBeNull();
    expect(draftToRestore('', '   ')).toBeNull();
  });
});
