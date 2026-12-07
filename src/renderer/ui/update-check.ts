// New DGGr releases: checks GitHub's latest release (through the allowlisted
// proxy, no cookies) on startup, periodically, when returning to the app, and when Settings opens. A newer release
// shows a pop-up once (AppPrefs.releaseNotified remembers which), and a banner at
// the top of Settings for as long as the app is older. Release text is shown as
// plain text nodes only (AGENTS.md rule 2); the link is built from the tag.

import type { Chat } from '../chat';
import type { GitHubChecks } from './github-checks';
import {
  isNewer,
  isReleaseTag,
  LATEST_RELEASE_API,
  parseLatestRelease,
  updateDecision,
  type LatestRelease,
} from '../core/releases';
import { autoFocus, h } from './dom';

const FIRST_CHECK_MS = 5_000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
/**
 * Coming back to the Android app (often many times an hour) looks up GitHub
 * again only after this long. The desktop window restored from the tray always
 * looks. GitHub allows 60 anonymous
 * requests an hour per IP address, which mobile networks share between many
 * users; a release already known is still shown at once.
 */
const RECHECK_ON_RETURN_MS = 10 * 60 * 1000;

interface InstallState {
  tag: string;
  phase: 'preparing' | 'failed' | 'handed-off';
  message: string;
}

export class UpdateChecker {
  /** The newer release, while there is one (drives the Settings banner). */
  latest: LatestRelease | null = null;
  currentVersion = '';
  private listeners = new Set<() => void>();
  private dialog: HTMLElement | null = null;
  private dialogActions: ReleaseActions | null = null;
  private inFlight: Promise<void> | null = null;
  private pending: LatestRelease | null = null;
  private notified = '';
  /** When GitHub last answered (performance.now()), or null. */
  private fetchedAt: number | null = null;
  installState: InstallState | null = null;
  /**
   * A Store copy is updated by the Store, which publishes days after GitHub (certification). A GitHub notice would
   * offer a version the user can't install yet, so such a copy never looks and never shows one.
   */
  private fromStore: boolean | undefined;

  constructor(
    private readonly chat: Chat,
    private readonly github: GitHubChecks,
  ) {}

  start(): void {
    setTimeout(() => void this.check(), FIRST_CHECK_MS);
    setInterval(() => void this.check(), CHECK_EVERY_MS);
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    this.dialogActions?.render();
    for (const l of [...this.listeners]) l();
  }

  /**
   * Concurrent triggers share the lookup. A known release can be shown as soon as the window returns, even offline.
   * `onReturn`: the window came back; skip the lookup if GitHub answered a moment ago.
   */
  async check(options: { onReturn?: boolean } = {}): Promise<void> {
    if (this.fromStore) return;
    const cached = this.showPendingIfVisible();
    const fresh = this.fetchedAt !== null && performance.now() - this.fetchedAt < RECHECK_ON_RETURN_MS;
    if (options.onReturn && fresh && !this.inFlight) {
      await cached;
      return;
    }
    this.inFlight ??= this.fetchLatest()
      .then(() => this.showPendingIfVisible())
      .finally(() => {
        this.inFlight = null;
      });
    await Promise.all([cached, this.inFlight]);
  }

  private async fetchLatest(): Promise<void> {
    try {
      // Settings and window restores can request a check before the startup timer fires.
      this.fromStore ??= (await this.chat.bridge.appInfo()).updatesFromStore;
      if (this.fromStore) return;
      const res = await this.github.get({
        url: LATEST_RELEASE_API,
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!res?.ok) return;
      this.fetchedAt = performance.now();
      const release = parseLatestRelease(JSON.parse(res.body));
      if (release) await this.updateLatest(release);
    } catch {
      /* offline or rate-limited: next time */
    }
  }

  /** Decides what to show for a release (also used by the self-test with a made-up release). */
  async handle(release: LatestRelease | null): Promise<void> {
    await this.updateLatest(release);
    await this.showPendingIfVisible();
  }

  private async updateLatest(release: LatestRelease | null): Promise<void> {
    const [info, prefs] = await Promise.all([this.chat.bridge.appInfo(), this.chat.bridge.prefs.get()]);
    this.currentVersion = info.version;
    this.fromStore = info.updatesFromStore;
    if (this.fromStore) release = null;
    // A preference read can finish before the desktop processes the last notice's IPC write.
    const saved = prefs?.releaseNotified;
    if (isReleaseTag(saved) && (!this.notified || isNewer(saved, this.notified))) this.notified = saved;
    const { banner, popup } = updateDecision(release, info.version, this.notified);
    const previousTag = this.latest?.tag;
    this.latest = banner ? release : null;
    this.pending = popup ? release : null;
    if (this.dialogOpen && this.latest?.tag !== previousTag) this.closeDialog();
    this.changed();
  }

  private async showPendingIfVisible(): Promise<void> {
    if (!this.pending) return;
    // The native window knows whether it is in the tray or the Android activity is in the background.
    // Read again after the network request, since the user can hide or restore the app while it runs.
    const info = await this.chat.bridge.appInfo().catch(() => null);
    const release = this.pending;
    if (!info?.visible || !release) return;
    this.pending = null;
    this.notified = release.tag;
    this.chat.bridge.prefs.setReleaseNotified(release.tag);
    this.showDialog(release);
  }

  open(release: LatestRelease): void {
    this.chat.bridge.openExternal(release.url);
  }

  /** Only the Update button initiates a download. Both views share the same attempt and its result. */
  async install(release: LatestRelease): Promise<void> {
    if (this.installState?.phase === 'preparing' || this.latest?.tag !== release.tag) return;
    const tag = release.tag;
    this.installState = { tag, phase: 'preparing', message: `Getting DGGr ${release.version} ready to install…` };
    this.changed();
    const retry = 'DGGr couldn’t start the update. Try again, or download it from the GitHub release page.';
    try {
      const attempted = await this.github.run(
        () => this.chat.bridge.installRelease(tag),
        (result) => result.githubResponse,
      );
      const result = attempted ?? {
        ok: false,
        message:
          'GitHub has limited update requests. Try again after ' +
          new Date(this.github.retryAt()).toLocaleString() +
          '.',
      };
      this.installState = {
        tag,
        phase: result.ok ? 'handed-off' : 'failed',
        message: result.message || (result.ok ? 'Continue with the update on your device.' : retry),
      };
    } catch {
      this.installState = { tag, phase: 'failed', message: retry };
    }
    this.changed();
  }

  private showDialog(release: LatestRelease): void {
    this.closeDialog();
    const close = () => this.closeDialog();
    const actions = new ReleaseActions(this, close);
    actions.render(release);
    const card = h(
      'div',
      { class: 'update-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'update-dialog-title' },
      h('h3', { id: 'update-dialog-title' }, `DGGr ${release.version} is out`),
      h('p', { class: 'muted' }, `You have ${this.currentVersion}.`),
      release.summary.length
        ? h(
            'ul',
            { class: 'update-summary' },
            release.summary.map((s) => h('li', null, s)),
          )
        : null,
      actions.el,
    );
    const backdrop = h('div', { class: 'update-dialog-backdrop' }, card);
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) close();
    });
    backdrop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
    });
    this.dialog = backdrop;
    this.dialogActions = actions;
    this.chat.layout.root.append(backdrop);
    autoFocus(actions.notes);
  }

  /** The pop-up, while it's open (the Android back gesture closes it). */
  get dialogOpen(): boolean {
    return !!this.dialog;
  }

  closeDialog(): void {
    this.dialog?.remove();
    this.dialog = null;
    this.dialogActions = null;
  }
}

/** Keep the same controls and live region mounted as release checks or downloads finish. */
export class ReleaseActions {
  readonly el: HTMLElement;
  readonly notes: HTMLButtonElement;
  private readonly update: HTMLButtonElement;
  private readonly status = h('p', { class: 'update-install-status', role: 'status', 'aria-live': 'polite' });
  private release: LatestRelease | null = null;

  constructor(
    private readonly checker: UpdateChecker,
    close?: () => void,
  ) {
    this.update = h('button', { class: 'btn btn-primary', type: 'button', dataset: { action: 'install-release' } });
    this.update.addEventListener('click', () => {
      if (this.release) void checker.install(this.release);
    });
    this.notes = h('button', { class: 'btn', type: 'button', dataset: { action: 'see-release' } }, 'See what’s new');
    this.notes.addEventListener('click', () => {
      if (this.release) checker.open(this.release);
      close?.();
    });
    const later = close
      ? h('button', { class: 'btn', type: 'button', dataset: { action: 'later' }, on: { click: close } }, 'Later')
      : null;
    this.el = h(
      'div',
      { class: 'update-actions' },
      this.status,
      h('div', { class: 'btn-row' }, this.update, this.notes, later),
    );
  }

  render(release = this.release): void {
    this.release = release;
    const attempt = this.checker.installState;
    const busy = attempt?.phase === 'preparing';
    const state = busy || attempt?.tag === release?.tag ? attempt : null;
    const labels = { preparing: 'Preparing…', failed: 'Try again', 'handed-off': 'Retry update' };
    this.update.disabled = !release || this.checker.latest?.tag !== release.tag || busy;
    const label = state ? labels[state.phase] : 'Update';
    if (this.update.textContent !== label) this.update.textContent = label;
    const message = state?.message ?? '';
    if (this.status.textContent !== message) this.status.textContent = message;
  }
}
