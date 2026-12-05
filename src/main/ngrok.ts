// "Start ngrok with DGGr" (power-user Kick chat): runs the user's own ngrok,
// `ngrok http 127.0.0.1:47822`, while Kick chat is on, and stops it when Kick
// chat is turned off or DGGr quits. ngrok stays the user's tool: they install it
// and add their authtoken; DGGr never sees the token and talks to no ngrok
// server itself. The public address comes from ngrok's own log (JSON on stdout),
// so DGGr doesn't need ngrok's local web API either.
//
// Only a file called ngrok(.exe) is ever started, with fixed arguments and no
// shell (isNgrokPath; findNgrok).

import type { ChildProcess, SpawnOptions } from 'node:child_process';
import path from 'node:path';
import { isNgrokPath, KICK_WEBHOOK_HOST, KICK_WEBHOOK_PORT, type NgrokStatus } from '../shared/external-chats';

export const NGROK_ARGS = [
  'http',
  `${KICK_WEBHOOK_HOST}:${KICK_WEBHOOK_PORT}`,
  '--log',
  'stdout',
  '--log-format',
  'json',
] as const;

export interface FindDeps {
  /** The PATH environment variable. */
  pathEnv: string;
  platform: NodeJS.Platform;
  /** %LOCALAPPDATA% on Windows ('' elsewhere), for the install folders checked after PATH. */
  localAppData: string;
  exists(file: string): boolean;
}

/**
 * Whether a file is there, for findNgrok. The Microsoft Store install (also what
 * `winget install ngrok -s msstore` gives) puts ngrok.exe in WindowsApps as an app
 * execution alias: running it works, but fs.existsSync/stat say it isn't there
 * (EACCES), so the link itself is checked with lstat.
 */
export function fileExists(lstat: (file: string) => unknown, file: string): boolean {
  try {
    lstat(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * The ngrok to run: the saved path if it's there; else the first ngrok on PATH, then
 * winget's and the Store's install folders (DGGr may have started before ngrok was
 * installed, with an older PATH); null if none.
 */
export function findNgrok(saved: string, deps: FindDeps): string | null {
  if (saved) return isNgrokPath(saved) && deps.exists(saved) ? saved : null;
  const name = deps.platform === 'win32' ? 'ngrok.exe' : 'ngrok';
  const separator = deps.platform === 'win32' ? ';' : ':';
  const dirs = deps.pathEnv.split(separator);
  if (deps.platform === 'win32' && deps.localAppData) {
    dirs.push(
      path.win32.join(deps.localAppData, 'Microsoft', 'WinGet', 'Links'),
      path.win32.join(deps.localAppData, 'Microsoft', 'WindowsApps'),
    );
  }
  for (const dir of dirs) {
    const clean = dir.trim().replace(/^"|"$/g, '');
    if (!clean) continue;
    const file = (deps.platform === 'win32' ? path.win32 : path.posix).join(clean, name);
    if (isNgrokPath(file) && deps.exists(file)) return file;
  }
  return null;
}

const ERRORS: Record<string, string> = {
  ERR_NGROK_4018:
    'ngrok needs your authtoken. Run “ngrok config add-authtoken …” once (step 8 of the guide), then turn this off and on again.',
  ERR_NGROK_105:
    'ngrok refused your authtoken. Copy it again from the ngrok dashboard and run “ngrok config add-authtoken …”.',
  ERR_NGROK_107:
    'ngrok refused your authtoken. Copy it again from the ngrok dashboard and run “ngrok config add-authtoken …”.',
  ERR_NGROK_108:
    'Your ngrok account already has a tunnel running (free accounts allow one). Close the other ngrok window, or turn off “Start ngrok with DGGr”.',
  ERR_NGROK_334:
    'Your ngrok address is already in use by another ngrok. Close the other ngrok window, or turn off “Start ngrok with DGGr”.',
};

export type NgrokEvent = { url: string } | { error: string };

/** One line of ngrok's output: the tunnel's address once it's up, an error, or null for anything else. */
export function parseNgrokLine(line: string): NgrokEvent | null {
  const code = /ERR_NGROK_\d+/.exec(line)?.[0];
  if (code) return { error: ERRORS[code] ?? `ngrok stopped with ${code}. Run ngrok yourself to see the details.` };
  let entry: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(line);
    if (!parsed || typeof parsed !== 'object') return null;
    entry = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  if (entry.msg === 'started tunnel' && typeof entry.url === 'string' && /^https:\/\/[\w.-]+$/.test(entry.url)) {
    return { url: entry.url };
  }
  if ((entry.lvl === 'crit' || entry.lvl === 'eror') && typeof entry.err === 'string' && entry.err) {
    return { error: `ngrok: ${entry.err.slice(0, 200)}` };
  }
  return null;
}

export interface RunnerDeps {
  find(saved: string): string | null;
  spawn(file: string, args: readonly string[], options: SpawnOptions): ChildProcess;
  onStatus(status: NgrokStatus): void;
  /** Saves the process id of the ngrok DGGr started (null once it's gone), for stopLeftoverNgrok. */
  remember?(pid: number | null): void;
}

export class NgrokRunner {
  private child: ChildProcess | null = null;
  private running = '';
  private current: NgrokStatus = { state: 'off', url: '', detail: '' };

  constructor(private readonly deps: RunnerDeps) {}

  get status(): NgrokStatus {
    return this.current;
  }

  /** Starts ngrok (found from `saved`, or on PATH) unless it's already running from there. */
  start(saved: string): void {
    const file = this.deps.find(saved);
    if (!file) {
      this.stop();
      this.set({
        state: 'error',
        url: '',
        detail: saved
          ? 'There’s no ngrok at the path you chose.'
          : 'DGGr can’t find ngrok. Install it (step 7 of the guide), or enter where ngrok.exe is.',
      });
      return;
    }
    if (this.child && this.running === file) return;
    this.stop();
    this.running = file;
    this.set({ state: 'starting', url: '', detail: 'Starting ngrok…' });
    let child: ChildProcess;
    try {
      child = this.deps.spawn(file, NGROK_ARGS, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      this.running = '';
      this.set({ state: 'error', url: '', detail: 'DGGr couldn’t start ngrok.' });
      return;
    }
    this.child = child;
    this.deps.remember?.(typeof child.pid === 'number' ? child.pid : null);
    let lastError = '';
    const read = (chunk: Buffer | string) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        const event = line.trim() ? parseNgrokLine(line.trim()) : null;
        if (!event || this.child !== child) continue;
        if ('url' in event) this.set({ state: 'up', url: event.url, detail: '' });
        else lastError = event.error;
      }
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    child.on('error', () => {
      if (this.child !== child) return;
      this.child = null;
      this.running = '';
      this.deps.remember?.(null);
      this.set({ state: 'error', url: '', detail: 'DGGr couldn’t start ngrok.' });
    });
    child.on('exit', (code) => {
      if (this.child !== child) return; // stopped on purpose, or replaced
      this.child = null;
      this.running = '';
      this.deps.remember?.(null);
      this.set({ state: 'error', url: '', detail: lastError || `ngrok stopped (exit code ${code ?? '?'}).` });
    });
  }

  /** Stops the ngrok DGGr started, if any. */
  stop(): void {
    const child = this.child;
    this.child = null;
    this.running = '';
    if (child) {
      if (child.exitCode === null) child.kill();
      this.deps.remember?.(null);
    }
    if (this.current.state !== 'off') this.set({ state: 'off', url: '', detail: '' });
  }

  private set(status: NgrokStatus): void {
    this.current = status;
    this.deps.onStatus(status);
  }
}

// ---------------------------------------------------------------------------
// A leftover ngrok from a DGGr that didn't shut down normally
// ---------------------------------------------------------------------------
// When DGGr is killed or crashes, its shutdown code doesn't run and the ngrok it
// started keeps running, holding the user's one free tunnel, so the next start
// fails with ERR_NGROK_108. DGGr saves the process id of the ngrok it starts
// (`remember`); at the next start, if that process is still running AND its
// command line is exactly DGGr's (an ngrok file with NGROK_ARGS), it's stopped.
// An ngrok the user started themselves never has that command line (DGGr's
// `--log stdout --log-format json`), so it's never touched, even if Windows
// reused the process id.

/** Whether a process command line is an ngrok DGGr started (ngrok or ngrok.exe, with exactly NGROK_ARGS). */
export function isDggrNgrok(commandLine: string): boolean {
  const line = commandLine.trim();
  const args = NGROK_ARGS.join(' ');
  if (!line.endsWith(` ${args}`)) return false;
  const program = line
    .slice(0, -args.length - 1)
    .trim()
    .replace(/^"|"$/g, '');
  return isNgrokPath(program);
}

/** The saved process id, or null if there's none or it isn't a plain positive number. */
export function parseSavedPid(text: string | null): number | null {
  if (!text) return null;
  try {
    const pid = (JSON.parse(text) as { pid?: unknown }).pid;
    return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 && pid < 2 ** 31 ? pid : null;
  } catch {
    return null;
  }
}

export interface LeftoverDeps {
  /** The saved file's text, or null when there's none. */
  read(): string | null;
  remove(): void;
  /** That process's command line, or null if it isn't running (or can't be read). */
  commandLine(pid: number): Promise<string | null>;
  kill(pid: number): void;
}

/** Stops the ngrok a previous DGGr left running, if there is one. True when one was stopped. */
export async function stopLeftoverNgrok(deps: LeftoverDeps): Promise<boolean> {
  const pid = parseSavedPid(deps.read());
  if (pid === null) {
    deps.remove();
    return false;
  }
  let stopped = false;
  try {
    const line = await deps.commandLine(pid);
    if (line !== null && isDggrNgrok(line)) {
      deps.kill(pid);
      stopped = true;
    }
  } catch {
    // Can't tell what it is: leave it alone.
  }
  deps.remove();
  return stopped;
}
