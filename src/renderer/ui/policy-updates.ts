import type { Chat } from '../chat';
import type { GitHubChecks } from './github-checks';
import {
  applyPublishedPolicy,
  currentPublishedPolicy,
  markPolicyNotified,
  parsePublishedPolicy,
  POLICY_CHECK_INTERVAL_MS,
  POLICY_URLS,
  policyCheckDue,
  readPolicyState,
  reconcileBundledPolicy,
  type PolicyKind,
  type PolicyState,
  type PublishedPolicy,
} from '../core/policy-updates';
import { h } from './dom';

const KINDS = ['terms', 'privacy'] as const;
const LABELS = { terms: 'Terms of Service', privacy: 'Privacy Policy' };
const KEY_PREFIX = 'dggr.policy.';

function bundledDocument(kind: PolicyKind): PublishedPolicy | null {
  const source = document.getElementById('dggr-' + kind + '-source');
  return source instanceof HTMLTextAreaElement ? parsePublishedPolicy(kind, source.value) : null;
}

export class PolicyUpdates {
  private readonly bundled = { terms: bundledDocument('terms'), privacy: bundledDocument('privacy') };
  private readonly unsaved = new Map<PolicyKind, string>();
  private inFlight: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dialog: HTMLDialogElement | null = null;

  constructor(
    private readonly chat: Chat,
    private readonly github: GitHubChecks,
  ) {}

  private read(kind: PolicyKind): PolicyState {
    let raw = this.unsaved.get(kind);
    if (raw === undefined) {
      try {
        raw = localStorage.getItem(KEY_PREFIX + kind) ?? undefined;
      } catch {
        // Private storage can be unavailable. Keep this session's changes in memory.
      }
    }
    return readPolicyState(kind, raw ?? null);
  }

  private save(kind: PolicyKind, state: PolicyState): void {
    const raw = JSON.stringify(state);
    try {
      localStorage.setItem(KEY_PREFIX + kind, raw);
      this.unsaved.delete(kind);
    } catch {
      this.unsaved.set(kind, raw);
    }
  }

  /** About reads locally even when another window downloaded the most recent copy. */
  source(kind: PolicyKind): string | null {
    return currentPublishedPolicy(kind, this.read(kind), this.bundled[kind])?.source ?? null;
  }

  start(): void {
    this.chat.bridge.onWindowShown(() => void this.check());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void this.check();
    });
    window.addEventListener('storage', (event) => {
      if (!document.hidden && event.key?.startsWith(KEY_PREFIX)) void this.check();
    });
    void this.check();
  }

  check(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    // Desktop windows share an origin. Only one can reserve a daily check or announce a revision.
    // Older WebViews without Web Locks have a single activity. Desktop also has a single designated main window.
    const run = () => this.checkDocuments();
    const work = navigator.locks
      ? navigator.locks.request('dggr-policy-updates', run)
      : this.chat.isExtraWindow
        ? Promise.resolve()
        : run();
    this.inFlight = work
      .catch(() => {
        // Unavailable storage, network or native window information must never interrupt chat.
      })
      .finally(() => {
        this.inFlight = null;
        if (this.timer !== null) clearTimeout(this.timer);
        const now = Date.now();
        const nextCheck = Math.min(
          ...KINDS.map(
            (kind) => (this.read(kind).lastAttempt ?? now - POLICY_CHECK_INTERVAL_MS) + POLICY_CHECK_INTERVAL_MS,
          ),
        );
        this.timer = setTimeout(
          () => void this.check(),
          Math.max(1000, Math.min(POLICY_CHECK_INTERVAL_MS, Math.max(nextCheck, this.github.retryAt()) - now)),
        );
      });
    return this.inFlight;
  }

  private async checkDocuments(): Promise<void> {
    const now = Date.now();
    const due: PolicyKind[] = [];
    for (const kind of KINDS) {
      const previous = this.read(kind);
      const { state } = reconcileBundledPolicy(previous, this.bundled[kind]);
      if (policyCheckDue(state, now) && this.github.retryAt() <= now) {
        // Reserve both attempts before starting I/O, even if the device restarts or GitHub limits the first request.
        this.save(kind, { ...state, lastAttempt: now });
        due.push(kind);
      } else if (state !== previous) {
        this.save(kind, state);
      }
    }
    for (const kind of due) {
      try {
        const response = await this.github.get({
          url: POLICY_URLS[kind],
          headers: { Accept: 'application/vnd.github.raw+json', 'User-Agent': 'DGGr' },
        });
        if (!response) break;
        if (!response.ok) continue;
        const doc = parsePublishedPolicy(kind, response.body);
        if (doc) this.save(kind, applyPublishedPolicy(this.read(kind), doc, this.bundled[kind]).state);
      } catch {
        // The last good copy stays available even if the other document's request fails.
      }
    }

    const changed: PublishedPolicy[] = [];
    for (const kind of KINDS) {
      const state = this.read(kind);
      if (state.source && state.source !== state.notified) {
        const doc = currentPublishedPolicy(kind, state, this.bundled[kind]);
        if (doc) changed.push(doc);
      }
    }
    if (!changed.length || document.hidden) return;
    const { visible } = await this.chat.bridge.appInfo();
    if (!visible || document.hidden) return;
    this.showNotice(changed);
    for (const doc of changed) this.save(doc.kind, markPolicyNotified(this.read(doc.kind), doc));
  }

  closeNotice(): boolean {
    if (!this.dialog) return false;
    this.dialog.close();
    this.dialog.remove();
    this.dialog = null;
    return true;
  }

  private showNotice(documents: PublishedPolicy[]): void {
    this.closeNotice();
    const labels = documents.map((doc) => LABELS[doc.kind]).join(' and ');
    const actions = documents.map(({ kind }) =>
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-primary',
          dataset: { action: 'read-' + kind },
          on: {
            click: () => {
              this.closeNotice();
              this.chat.menus.get('about')?.openDocument(kind);
            },
          },
        },
        'Read ' + LABELS[kind],
      ),
    );
    const dismiss = h(
      'button',
      {
        type: 'button',
        class: 'btn',
        dataset: { action: 'dismiss-policy' },
        on: {
          click: () => this.closeNotice(),
        },
      },
      'Dismiss',
    );
    const dialog = h(
      'dialog',
      { class: 'update-dialog policy-notice', 'data-policy-notice': '', 'aria-labelledby': 'policy-notice-title' },
      h('h3', { id: 'policy-notice-title' }, 'DGGr updated its ' + labels),
      h('p', null, 'You can read the changes now or find them later in About DGGr.'),
      h('div', { class: 'btn-row' }, ...actions, dismiss),
    );
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.closeNotice();
    });
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    this.chat.layout.root.append(dialog);
    this.dialog = dialog;
    dialog.showModal();
  }
}
