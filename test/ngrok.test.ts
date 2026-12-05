import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import {
  fileExists,
  findNgrok,
  isDggrNgrok,
  NGROK_ARGS,
  NgrokRunner,
  parseNgrokLine,
  parseSavedPid,
  stopLeftoverNgrok,
} from '../src/main/ngrok';
import {
  DEFAULT_EXTERNAL_CHATS,
  isNgrokPath,
  parseExternalChats,
  parseNgrokStatus,
  type NgrokStatus,
} from '../src/shared/external-chats';

describe('which ngrok DGGr may run', () => {
  it.each([
    ['C:\\Tools\\ngrok.exe', true],
    ['C:/Users/me/AppData/Local/Microsoft/WindowsApps/ngrok.exe', true],
    ['/usr/local/bin/ngrok', true],
    ['C:\\Tools\\NGROK.EXE', true],
    ['ngrok.exe', false], // not absolute
    ['C:\\Tools\\evil.exe', false],
    ['C:\\Tools\\ngrok.exe.bat', false],
    ['C:\\Tools\\notngrok.exe', false],
    ['C:\\Tools\\ngrok.exe"', false],
    ['C:\\Tools\\ngrok.exe\n', false],
  ])('%s → %s', (path, ok) => expect(isNgrokPath(path)).toBe(ok));

  it('is off by default and keeps a valid saved path only', () => {
    expect(DEFAULT_EXTERNAL_CHATS.kick).toMatchObject({ startNgrok: false, ngrokPath: '' });
    expect(parseExternalChats({ kick: { startNgrok: true, ngrokPath: 'C:\\Tools\\ngrok.exe' } }).kick).toMatchObject({
      startNgrok: true,
      ngrokPath: 'C:\\Tools\\ngrok.exe',
    });
    expect(parseExternalChats({ kick: { startNgrok: 'yes', ngrokPath: 'C:\\evil.exe' } }).kick).toMatchObject({
      startNgrok: false,
      ngrokPath: '',
    });
  });

  it('finds the saved ngrok, or the first one on PATH', () => {
    const files = new Set(['C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\ngrok.exe', 'D:\\ngrok.exe']);
    const deps = {
      pathEnv: 'C:\\Windows;"C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps";;D:\\',
      platform: 'win32' as const,
      localAppData: '',
      exists: (f: string) => files.has(f),
    };
    expect(findNgrok('', deps)).toBe('C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\ngrok.exe');
    expect(findNgrok('D:\\ngrok.exe', deps)).toBe('D:\\ngrok.exe');
    expect(findNgrok('E:\\ngrok.exe', deps)).toBeNull(); // chosen but not there: no guessing
    expect(findNgrok('D:\\other.exe', deps)).toBeNull();
    expect(findNgrok('', { ...deps, pathEnv: 'C:\\Windows' })).toBeNull();
  });

  it('also looks where winget and the Store install ngrok, if PATH doesn’t have it', () => {
    const local = 'C:\\Users\\me\\AppData\\Local';
    const deps = { pathEnv: 'C:\\Windows', platform: 'win32' as const, localAppData: local };
    const store = `${local}\\Microsoft\\WindowsApps\\ngrok.exe`;
    const winget = `${local}\\Microsoft\\WinGet\\Links\\ngrok.exe`;
    expect(findNgrok('', { ...deps, exists: (f) => f === store })).toBe(store);
    expect(findNgrok('', { ...deps, exists: (f) => f === winget || f === store })).toBe(winget);
  });

  it('counts the Store’s app alias as there, though stat can’t read it', () => {
    expect(fileExists(() => ({}), 'x')).toBe(true);
    const missing = () => {
      throw Object.assign(new Error('nope'), { code: 'ENOENT' });
    };
    expect(fileExists(missing, 'x')).toBe(false);
  });
});

describe('ngrok output', () => {
  it('gives the tunnel address once it starts', () => {
    const line = JSON.stringify({
      lvl: 'info',
      msg: 'started tunnel',
      obj: 'tunnels',
      addr: 'http://127.0.0.1:47822',
      url: 'https://abc-123.ngrok-free.app',
    });
    expect(parseNgrokLine(line)).toEqual({ url: 'https://abc-123.ngrok-free.app' });
    expect(parseNgrokLine(JSON.stringify({ msg: 'started tunnel', url: 'javascript:alert(1)' }))).toBeNull();
    expect(parseNgrokLine(JSON.stringify({ lvl: 'info', msg: 'client session established' }))).toBeNull();
    expect(parseNgrokLine('not json')).toBeNull();
  });

  it('explains the errors people hit', () => {
    expect(parseNgrokLine('ERROR:  authentication failed: ... ERR_NGROK_4018')).toMatchObject({
      error: expect.stringContaining('authtoken'),
    });
    expect(
      parseNgrokLine(JSON.stringify({ lvl: 'eror', err: 'limited to 1 simultaneous session ERR_NGROK_108' })),
    ).toMatchObject({ error: expect.stringContaining('already has a tunnel') });
    expect(parseNgrokLine('ERR_NGROK_9999')).toMatchObject({ error: expect.stringContaining('ERR_NGROK_9999') });
    expect(parseNgrokLine(JSON.stringify({ lvl: 'crit', err: 'something broke' }))).toEqual({
      error: 'ngrok: something broke',
    });
  });

  it('checks the status it passes to the page', () => {
    expect(parseNgrokStatus({ state: 'up', url: 'https://a.ngrok-free.app', detail: '' })).toEqual({
      state: 'up',
      url: 'https://a.ngrok-free.app',
      detail: '',
    });
    expect(parseNgrokStatus({ state: 'up', url: 'http://evil', detail: '' })?.url).toBe('');
    expect(parseNgrokStatus({ state: 'weird' })).toBeNull();
  });
});

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  exitCode: number | null = null;
  killed = false;
  kill(): boolean {
    this.killed = true;
    this.exitCode = 1;
    this.emit('exit', 1);
    return true;
  }
}

function harness(found: string | null = 'C:\\Tools\\ngrok.exe') {
  const children: FakeChild[] = [];
  const spawned: { file: string; args: readonly string[]; options: unknown }[] = [];
  const statuses: NgrokStatus[] = [];
  const runner = new NgrokRunner({
    find: () => found,
    spawn: (file, args, options) => {
      spawned.push({ file, args, options });
      const child = new FakeChild();
      children.push(child);
      return child as unknown as ChildProcess;
    },
    onStatus: (s) => statuses.push(s),
  });
  return { runner, children, spawned, statuses };
}

describe('running ngrok', () => {
  it('starts the fixed command without a shell and reports the address', () => {
    const h = harness();
    h.runner.start('');
    expect(h.spawned).toEqual([
      {
        file: 'C:\\Tools\\ngrok.exe',
        args: NGROK_ARGS,
        options: { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] },
      },
    ]);
    expect(NGROK_ARGS).toEqual(['http', '127.0.0.1:47822', '--log', 'stdout', '--log-format', 'json']);
    expect(h.runner.status.state).toBe('starting');
    h.children[0]!.stdout.emit(
      'data',
      `${JSON.stringify({ msg: 'started tunnel', url: 'https://x.ngrok-free.app' })}\n`,
    );
    expect(h.runner.status).toEqual({ state: 'up', url: 'https://x.ngrok-free.app', detail: '' });
    h.runner.start(''); // already running from there: nothing new
    expect(h.spawned).toHaveLength(1);
  });

  it('stops it, without calling that a failure', () => {
    const h = harness();
    h.runner.start('');
    h.runner.stop();
    expect(h.children[0]!.killed).toBe(true);
    expect(h.runner.status).toEqual({ state: 'off', url: '', detail: '' });
  });

  it('says why ngrok ended on its own', () => {
    const h = harness();
    h.runner.start('');
    h.children[0]!.stderr.emit('data', 'ERROR: authentication failed ERR_NGROK_4018\r\n');
    h.children[0]!.exitCode = 1;
    h.children[0]!.emit('exit', 1);
    expect(h.runner.status).toMatchObject({ state: 'error', detail: expect.stringContaining('authtoken') });
  });

  it('says when ngrok can’t be found', () => {
    const h = harness(null);
    h.runner.start('');
    expect(h.spawned).toEqual([]);
    expect(h.runner.status).toMatchObject({ state: 'error', detail: expect.stringContaining('can’t find ngrok') });
    h.runner.start('C:\\Tools\\ngrok.exe');
    expect(h.runner.status).toMatchObject({ detail: expect.stringContaining('no ngrok at the path') });
  });
});

describe('a leftover ngrok from a crashed DGGr', () => {
  const ours =
    'C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\ngrok.exe http 127.0.0.1:47822 --log stdout --log-format json';

  it('is recognised only by DGGr’s exact command line', () => {
    expect(isDggrNgrok(ours)).toBe(true);
    expect(isDggrNgrok(`"C:\\Program Files\\ngrok\\ngrok.exe" ${NGROK_ARGS.join(' ')}`)).toBe(true);
    expect(isDggrNgrok('/usr/local/bin/ngrok http 127.0.0.1:47822 --log stdout --log-format json')).toBe(true);
    // The user's own ngrok, run by hand (no JSON log flags), is never touched.
    expect(isDggrNgrok('C:\\Tools\\ngrok.exe http 127.0.0.1:47822')).toBe(false);
    expect(isDggrNgrok('C:\\Tools\\ngrok.exe http 8080 --log stdout --log-format json')).toBe(false);
    expect(isDggrNgrok('C:\\Windows\\notepad.exe http 127.0.0.1:47822 --log stdout --log-format json')).toBe(false);
  });

  it('reads only a plain saved process id', () => {
    expect(parseSavedPid('{"pid":1234}')).toBe(1234);
    expect(parseSavedPid('{"pid":-1}')).toBeNull();
    expect(parseSavedPid('{"pid":"1234"}')).toBeNull();
    expect(parseSavedPid('nonsense')).toBeNull();
    expect(parseSavedPid(null)).toBeNull();
  });

  function leftover(saved: string | null, line: string | null) {
    const killed: number[] = [];
    let removed = false;
    return {
      killed,
      removed: () => removed,
      deps: {
        read: () => saved,
        remove: () => {
          removed = true;
        },
        commandLine: async () => line,
        kill: (pid: number) => killed.push(pid),
      },
    };
  }

  it('stops DGGr’s own leftover ngrok and forgets it', async () => {
    const l = leftover('{"pid":4321}', ours);
    expect(await stopLeftoverNgrok(l.deps)).toBe(true);
    expect(l.killed).toEqual([4321]);
    expect(l.removed()).toBe(true);
  });

  it('leaves anything else alone: gone, the user’s own ngrok, or another program with that id', async () => {
    for (const line of [null, 'C:\\Tools\\ngrok.exe http 127.0.0.1:47822', 'C:\\Windows\\explorer.exe']) {
      const l = leftover('{"pid":4321}', line);
      expect(await stopLeftoverNgrok(l.deps)).toBe(false);
      expect(l.killed).toEqual([]);
      expect(l.removed()).toBe(true);
    }
    const none = leftover(null, ours);
    expect(await stopLeftoverNgrok(none.deps)).toBe(false);
    expect(none.killed).toEqual([]);
  });

  it('saves the running ngrok’s id and forgets it when it stops', () => {
    const remembered: (number | null)[] = [];
    const child = new FakeChild();
    Object.assign(child, { pid: 777 });
    const runner = new NgrokRunner({
      find: () => 'C:\\Tools\\ngrok.exe',
      spawn: () => child as unknown as ChildProcess,
      onStatus: () => {},
      remember: (pid) => remembered.push(pid),
    });
    runner.start('');
    runner.stop();
    expect(remembered).toEqual([777, null]);
  });
});
