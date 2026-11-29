// New DGGr releases: checks GitHub's latest release (through the allowlisted
// proxy, no cookies) on startup, periodically, when returning to the app, and when Settings opens. A newer release
// shows a pop-up once (AppPrefs.releaseNotified remembers which), and a banner at
// the top of Settings for as long as the app is older. Release text is shown as
// plain text nodes only (AGENTS.md rule 2); the link is built from the tag.

import type { Chat } from '../chat';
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

export class UpdateChecker {
  /** The newer release, while there is one (drives the Settings banner). */
  latest: LatestRelease | null = null;
  currentVersion = '';
  private listeners = new Set<() => void>();
  private dialog: HTMLElement | null = null;
  private inFlight: Promise<void> | null = null;
  private pending: LatestRelease | null = null;
  private notified = '';

  constructor(private readonly chat: Chat) {}

  start(): void {
    setTimeout(() => void this.check(), FIRST_CHECK_MS);
    setInterval(() => void this.check(), CHECK_EVERY_MS);
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Concurrent triggers share the lookup. A known release can be shown as soon as the window returns, even offline. */
  async check(): Promise<void> {
    const cached = this.showPendingIfVisible();
    this.inFlight ??= this.fetchLatest()
      .then(() => this.showPendingIfVisible())
      .finally(() => {
        this.inFlight = null;
      });
    await Promise.all([cached, this.inFlight]);
  }

  private async fetchLatest(): Promise<void> {
    try {
      const res = await this.chat.bridge.http({
        url: LATEST_RELEASE_API,
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!res.ok) return;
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
    // A preference read can finish before the desktop processes the last notice's IPC write.
    const saved = prefs?.releaseNotified;
    if (isReleaseTag(saved) && (!this.notified || isNewer(saved, this.notified))) this.notified = saved;
    const { banner, popup } = updateDecision(release, info.version, this.notified);
    this.latest = banner ? release : null;
    this.pending = popup ? release : null;
    for (const l of [...this.listeners]) l();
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

  private showDialog(release: LatestRelease): void {
    this.dialog?.remove();
    const close = () => {
      this.dialog?.remove();
      this.dialog = null;
    };
    const see = h(
      'button',
      { class: 'btn btn-primary', type: 'button', dataset: { action: 'see-release' } },
      'See what’s new',
    );
    see.addEventListener('click', () => {
      this.open(release);
      close();
    });
    const later = h('button', { class: 'btn', type: 'button', dataset: { action: 'later' } }, 'Later');
    later.addEventListener('click', close);
    const card = h(
      'div',
      { class: 'update-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'update-dialog-title' },
      h('h3', { id: 'update-dialog-title' }, `DGGr ${release.version} is out`),
      h('p', { class: 'muted' }, `You have ${this.currentVersion}. Download the new version from GitHub.`),
      release.summary.length
        ? h(
            'ul',
            { class: 'update-summary' },
            release.summary.map((s) => h('li', null, s)),
          )
        : null,
      h('div', { class: 'btn-row' }, see, later),
    );
    const backdrop = h('div', { class: 'update-dialog-backdrop' }, card);
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) close();
    });
    backdrop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
    });
    this.dialog = backdrop;
    this.chat.layout.root.append(backdrop);
    autoFocus(see);
  }

  /** The pop-up, while it's open (the Android back gesture closes it). */
  get dialogOpen(): boolean {
    return !!this.dialog;
  }

  closeDialog(): void {
    this.dialog?.remove();
    this.dialog = null;
  }
}
