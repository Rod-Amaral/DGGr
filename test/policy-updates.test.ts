import { describe, expect, it } from 'vitest';
import {
  applyPublishedPolicy,
  currentPublishedPolicy,
  markPolicyNotified,
  parsePublishedPolicy,
  POLICY_CHECK_INTERVAL_MS,
  policyCheckDue,
  POLICY_URLS,
  readPolicyState,
  reconcileBundledPolicy,
} from '../src/renderer/core/policy-updates';

const terms = (date: string, text = 'Use DGGr.') => `# DGGr Terms of Service\n\n**Published: ${date}**\n\n${text}`;
const privacy = (date: string, text = 'What we store.') =>
  `# DGGr privacy policy\n\n_Last updated: ${date}_\n\n<!-- dggr-published-policy -->\n\n${text}`;
const published = (date: string, text?: string) => parsePublishedPolicy('terms', terms(date, text))!;

describe('published policy documents', () => {
  it('only fetches the two fixed files from the public main branch', () => {
    expect(POLICY_URLS).toEqual({
      terms: 'https://api.github.com/repos/Rod-Amaral/DGGr/contents/TERMS.md?ref=main',
      privacy: 'https://api.github.com/repos/Rod-Amaral/DGGr/contents/PRIVACY.md?ref=main',
    });
  });
  it('requires the correct document heading and immediate publication metadata and body', () => {
    const p = privacy('6 December 2026');
    expect(parsePublishedPolicy('privacy', p)?.published).toBe('2026-12-06');
    expect(parsePublishedPolicy('privacy', p.replace('<!-- dggr-published-policy -->', ''))).toBeNull();
    expect(
      parsePublishedPolicy(
        'privacy',
        p.replace('<!-- dggr-published-policy -->', 'Draft\n<!-- dggr-published-policy -->'),
      ),
    ).toBeNull();
    expect(parsePublishedPolicy('terms', p)).toBeNull();
    expect(parsePublishedPolicy('privacy', terms('2026-12-06'))).toBeNull();
    expect(
      parsePublishedPolicy('terms', '# DGGr Terms of Service\n\n**Draft for review · 6 December 2026.**'),
    ).toBeNull();
    expect(
      parsePublishedPolicy('terms', '# DGGr Terms of Service\nDraft\n**Published: 2026-12-06**\nUse DGGr.'),
    ).toBeNull();
    expect(parsePublishedPolicy('terms', terms('2026-12-06', ''))).toBeNull();
  });
  it('validates actual calendar dates in each published format', () => {
    expect(parsePublishedPolicy('terms', terms('2024-02-29'))?.published).toBe('2024-02-29');
    expect(parsePublishedPolicy('privacy', privacy('29 February 2024'))?.published).toBe('2024-02-29');
    for (const date of ['2026-02-29', '2026-13-01', '2026-04-31', '2026-2-01', '06/12/2026']) {
      expect(parsePublishedPolicy('terms', terms(date))).toBeNull();
    }
    for (const date of ['31 November 2026', '1 Nope 2026', '00 December 2026']) {
      expect(parsePublishedPolicy('privacy', privacy(date))).toBeNull();
    }
  });
  it('normalizes line endings, bounds bytes, and detects edits made on the same day', () => {
    const source = terms('2026-12-06');
    expect(parsePublishedPolicy('terms', source.replaceAll('\n', '\r\n') + '\n')).toEqual(published('2026-12-06'));
    expect(published('2026-12-06', 'Changed.').revision).not.toBe(published('2026-12-06').revision);
    expect(parsePublishedPolicy('terms', terms('2026-12-06', 'é'.repeat(33_000)))).toBeNull();
  });
});

describe('policy update cache', () => {
  const empty = readPolicyState('terms', null);
  const old = published('2026-12-04');
  const changed = published('2026-12-05', 'Second edition.');
  it('starts on the bundled version without a notice and remembers a failed check for a full day', () => {
    const initial = reconcileBundledPolicy(empty, old);
    expect(initial.notify).toBe(false);
    expect(initial.state.notified).toBe(old.revision);
    const attempted = { ...initial.state, lastAttempt: 1_000 };
    const restored = readPolicyState('terms', JSON.stringify(attempted));
    expect(restored).toEqual(attempted);
    expect(policyCheckDue(empty, 1_000)).toBe(true);
    expect(policyCheckDue(restored, 1_000 + POLICY_CHECK_INTERVAL_MS - 1)).toBe(false);
    expect(policyCheckDue(restored, 1_000 + POLICY_CHECK_INTERVAL_MS)).toBe(true);
    expect(policyCheckDue(restored, 999)).toBe(true);
    expect(applyPublishedPolicy(restored, old, old).notify).toBe(false);
  });
  it('notifies once a draft is first published, preserves a pending notice across restarts, and acknowledges only what was shown', () => {
    const draft = reconcileBundledPolicy(empty, null);
    expect(currentPublishedPolicy('terms', draft.state, null)).toBeNull();
    const update = applyPublishedPolicy(draft.state, old, null);
    expect(update.notify).toBe(true);
    const restarted = readPolicyState('terms', JSON.stringify(update.state));
    expect(reconcileBundledPolicy(restarted, null).notify).toBe(true);
    const next = applyPublishedPolicy(restarted, changed, null);
    expect(markPolicyNotified(next.state, old)).toBe(next.state);
    expect(applyPublishedPolicy(markPolicyNotified(next.state, changed), changed, null).notify).toBe(false);
  });
  it('reports an offline bundled upgrade but never replaces a newer cached publication with an older one', () => {
    const initial = reconcileBundledPolicy(empty, old).state;
    const updated = reconcileBundledPolicy(initial, changed);
    expect(updated.notify).toBe(true);
    expect(currentPublishedPolicy('terms', initial, changed)).toEqual(changed);
    const acknowledged = markPolicyNotified(updated.state, changed);
    expect(applyPublishedPolicy(acknowledged, old, changed).state.source).toBe(changed.source);
    expect(reconcileBundledPolicy(acknowledged, old).notify).toBe(false);
    expect(currentPublishedPolicy('terms', acknowledged, null)).toEqual(changed);
  });
  it('handles same-day successive edits and a changed installed copy of the policy', () => {
    const original = reconcileBundledPolicy(empty, old).state;
    const second = published(old.published, 'A revised version.');
    const third = published(old.published, 'A third version.');
    expect(reconcileBundledPolicy(original, second).state.source).toBe(second.source);
    const remote = applyPublishedPolicy(original, third, old);
    expect(remote.notify).toBe(true);
    expect(currentPublishedPolicy('terms', remote.state, second)).toEqual(third);
    const refetched = applyPublishedPolicy(markPolicyNotified(remote.state, third), second, second);
    expect(refetched.state.source).toBe(second.source);
    expect(refetched.notify).toBe(true);
  });
  it('ignores malformed local state without suppressing a real change', () => {
    for (const raw of ['{', 'null', 'true', '[]']) expect(readPolicyState('terms', raw)).toEqual(empty);
    const state = readPolicyState('privacy', JSON.stringify({ lastAttempt: -1, source: old.source, notified: 12 }));
    expect(state).toEqual(empty);
  });
});
