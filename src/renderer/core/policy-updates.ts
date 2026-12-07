import { RELEASES_REPO } from './releases';

export type PolicyKind = 'terms' | 'privacy';
export const POLICY_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const CONTENTS_URL = `https://api.github.com/repos/${RELEASES_REPO}/contents`;
export const POLICY_URLS: Record<PolicyKind, string> = {
  terms: `${CONTENTS_URL}/TERMS.md?ref=main`,
  privacy: `${CONTENTS_URL}/PRIVACY.md?ref=main`,
};
const MAX_POLICY_BYTES = 64 * 1024;
const MONTHS = 'January February March April May June July August September October November December'.split(' ');

export interface PublishedPolicy {
  kind: PolicyKind;
  source: string;
  /** Normalized source identifies edits even if two versions were published on the same day. */
  revision: string;
  /** Calendar date in YYYY-MM-DD format, for comparing cached and bundled editions. */
  published: string;
}

export function parsePublishedPolicy(kind: PolicyKind, raw: string): PublishedPolicy | null {
  if (
    typeof raw !== 'string' ||
    raw.length > MAX_POLICY_BYTES ||
    new TextEncoder().encode(raw).length > MAX_POLICY_BYTES
  )
    return null;
  const source = raw.replace(/\r\n?/g, '\n').trim();
  const lines = source.split('\n').filter((line) => line.trim() !== '');
  let published: string;
  if (kind === 'terms') {
    if (lines[0] !== '# DGGr Terms of Service' || lines.length < 3) return null;
    const match = /^\*\*Published: (\d{4}-\d{2}-\d{2})\*\*$/.exec(lines[1]!);
    if (!match) return null;
    published = match[1]!;
  } else {
    if (lines[0] !== '# DGGr privacy policy' || lines[2] !== '<!-- dggr-published-policy -->' || lines.length < 4)
      return null;
    const match = /^_Last updated: (\d{1,2}) ([A-Za-z]+) (\d{4})_$/.exec(lines[1]!);
    if (!match) return null;
    const month = MONTHS.indexOf(match[2]!) + 1;
    published = `${match[3]}-${String(month).padStart(2, '0')}-${match[1]!.padStart(2, '0')}`;
  }
  const time = Date.parse(`${published}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== published) return null;
  return { kind, source, revision: source, published };
}

export interface PolicyState {
  /** Persisted before making a request, so an unavailable document is checked at most once per day. */
  lastAttempt: number | null;
  source: string | null;
  notified: string | null;
  /** Undefined before first launch, null when the last installed bundle contained a draft. */
  bundled?: string | null;
}

export function readPolicyState(kind: PolicyKind, stored: string | null): PolicyState {
  const empty: PolicyState = { lastAttempt: null, source: null, notified: null };
  if (!stored) return empty;
  try {
    const value: unknown = JSON.parse(stored);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return empty;
    const fields = value as Record<string, unknown>;
    const validSource = (field: unknown) =>
      typeof field === 'string' ? (parsePublishedPolicy(kind, field)?.source ?? null) : null;
    const stamp = fields.lastAttempt;
    return {
      lastAttempt: typeof stamp === 'number' && Number.isSafeInteger(stamp) && stamp >= 0 ? stamp : null,
      source: validSource(fields.source),
      notified: validSource(fields.notified),
      ...(Object.hasOwn(fields, 'bundled') ? { bundled: validSource(fields.bundled) } : {}),
    };
  } catch {
    return empty;
  }
}

export function policyCheckDue(state: PolicyState, now: number): boolean {
  // A backwards wall-clock change should not suppress checks until the old date is reached.
  return state.lastAttempt === null || state.lastAttempt > now || now - state.lastAttempt >= POLICY_CHECK_INTERVAL_MS;
}

function decision(state: PolicyState) {
  return { state, notify: state.source !== null && state.source !== state.notified };
}

export function reconcileBundledPolicy(state: PolicyState, bundled: PublishedPolicy | null) {
  const revision = bundled?.revision ?? null;
  if (state.bundled === revision) return decision(state);
  if (state.bundled === undefined && !state.source && !state.notified) {
    // The policy that came with a fresh install is the starting point for future changes.
    return decision({ ...state, bundled: revision, source: revision, notified: revision });
  }
  const next = { ...state, bundled: revision };
  if (bundled) {
    const cached = state.source && parsePublishedPolicy(bundled.kind, state.source);
    // If both dates match, retain a separately fetched revision until the server can settle the order.
    if (
      !cached ||
      bundled.published > cached.published ||
      (bundled.published === cached.published && state.source === state.bundled)
    ) {
      next.source = bundled.source;
    }
  }
  return decision(next);
}

export function applyPublishedPolicy(state: PolicyState, doc: PublishedPolicy, bundled: PublishedPolicy | null) {
  const baseline = reconcileBundledPolicy(state, bundled).state;
  const current = baseline.source && parsePublishedPolicy(doc.kind, baseline.source);
  if (current && doc.published < current.published) return decision(baseline);
  return decision({ ...baseline, source: doc.source });
}

export function currentPublishedPolicy(
  kind: PolicyKind,
  state: PolicyState,
  bundled: PublishedPolicy | null,
): PublishedPolicy | null {
  const { source } = reconcileBundledPolicy(state, bundled).state;
  return source ? parsePublishedPolicy(kind, source) : null;
}

/** A notice for an older revision may finish after a new revision has arrived. */
export function markPolicyNotified(state: PolicyState, doc: PublishedPolicy): PolicyState {
  return state.source === doc.source ? { ...state, notified: doc.revision } : state;
}
