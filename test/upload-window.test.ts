import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { setupUploadSession, UploadWindow } from '../src/main/upload-window';
import { uploadHost } from '../src/shared/uploads';

const { onBeforeSendHeaders, setMenuBarVisibility } = vi.hoisted(() => ({
  onBeforeSendHeaders: vi.fn(),
  setMenuBarVisibility: vi.fn(),
}));

vi.mock('electron', () => ({
  session: {
    fromPartition: () => ({
      setUserAgent: vi.fn(),
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      on: vi.fn(),
      webRequest: { onBeforeSendHeaders },
    }),
  },
  BrowserWindow: class extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      id: 1,
      getURL: vi.fn(() => ''),
      loadURL: vi.fn(async () => {}),
      executeJavaScriptInIsolatedWorld: vi.fn(async () => {}),
      debugger: Object.assign(new EventEmitter(), {
        attach: vi.fn(),
        isAttached: vi.fn(() => true),
        sendCommand: vi.fn(async () => {}),
      }),
    });
    setMenuBarVisibility = setMenuBarVisibility;
    isDestroyed = vi.fn(() => false);
    isMinimized = vi.fn(() => false);
    isVisible = vi.fn(() => false);
    show = vi.fn();
    focus = vi.fn();
    close(): void {
      this.emit('closed');
    }
    destroy(): void {
      this.close();
    }
  },
}));

it('identifies only Litterbox upload POSTs, including when a redirect reuses the upload headers', () => {
  const ordinary = 'normal browser';
  const api = 'https://litterbox.catbox.moe/resources/internals/api.php';
  setupUploadSession(ordinary);
  const listener = onBeforeSendHeaders.mock.lastCall![0];
  const headers = { 'user-agent': ordinary, Accept: '*/*' };
  const apply = (url: string, method: string) => {
    const callback = vi.fn();
    listener({ url, method, requestHeaders: headers }, callback);
    return callback.mock.lastCall![0].requestHeaders;
  };
  expect(apply(api, 'POST')).toEqual({ 'user-agent': 'DGGr', Accept: '*/*' });
  expect(apply('https://femboy.beauty/api/upload', 'POST')).toEqual({ 'user-agent': ordinary, Accept: '*/*' });
  expect(apply(api, 'GET')['user-agent']).toBe(ordinary);
  expect(apply('https://litterbox.catbox.moe/', 'POST')['user-agent']).toBe(ordinary);
  expect(apply('https://litterbox.catbox.moe:8443/resources/internals/api.php', 'POST')['user-agent']).toBe(ordinary);
});

const litterbox = uploadHost('litterbox');

function setup() {
  const upload = new UploadWindow({ onLinks: vi.fn() });
  upload.open(litterbox, { litterboxExpiry: '24h' });
  const window = upload.window!;
  const page = window.webContents;
  const select = vi.mocked(page.executeJavaScriptInIsolatedWorld);
  const load = (url: string = litterbox.url) => {
    vi.mocked(page.getURL).mockReturnValue(url);
    page.emit('did-finish-load');
  };
  return { upload, window, select, load };
}

describe('Litterbox window reuse', () => {
  it('updates the saved expiry in the open window and keeps a manual choice when the preference is unchanged', () => {
    const { upload, window, select, load } = setup();
    try {
      load();
      expect(select).toHaveBeenCalledTimes(1);
      upload.open(litterbox, { litterboxExpiry: '72h' });
      expect(upload.window).toBe(window);
      expect(select).toHaveBeenCalledTimes(2);
      expect(select.mock.lastCall?.[1][0]?.code).toContain('"72h"');

      upload.open(litterbox, { litterboxExpiry: '72h' });
      expect(select).toHaveBeenCalledTimes(2);
    } finally {
      upload.close();
    }
  });

  it('uses the newest preference when the host page finishes loading or is reloaded', () => {
    const { upload, select, load } = setup();
    try {
      upload.open(litterbox, { litterboxExpiry: '12h' });
      expect(select).not.toHaveBeenCalled();
      load('https://example.com/');
      expect(select).not.toHaveBeenCalled();
      load();
      expect(select).toHaveBeenCalledTimes(1);
      expect(select.mock.lastCall?.[1][0]?.code).toContain('"12h"');
      load();
      expect(select.mock.lastCall?.[1][0]?.code).toContain('"12h"');
    } finally {
      upload.close();
    }
  });
});

it('hands an automatic batch to the file input once across overlapping page loads and releases it on close', async () => {
  vi.useFakeTimers();
  const files = ['/staged/image.png'];
  const release = vi.fn();
  const upload = new UploadWindow({ onLinks: vi.fn() }, { paths: files, release });
  let finishHandoff!: () => void;
  const handoff = new Promise<void>((resolve) => {
    finishHandoff = resolve;
  });

  try {
    const host = uploadHost('femboy');
    upload.open(host);
    const page = upload.window!.webContents;
    vi.mocked(page.getURL).mockReturnValue(host.url);
    const command = vi.mocked(page.debugger.sendCommand);
    command.mockImplementation(async (name) => {
      if (name === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (name === 'DOM.querySelector') return { nodeId: 2 };
      if (name === 'DOM.setFileInputFiles') await handoff;
    });

    page.emit('did-finish-load');
    await vi.advanceTimersByTimeAsync(0);
    const dispatches = () => command.mock.calls.filter(([name]) => name === 'DOM.setFileInputFiles');
    expect(dispatches()).toEqual([['DOM.setFileInputFiles', { files, nodeId: 2 }]]);

    page.emit('did-finish-load');
    await vi.advanceTimersByTimeAsync(0);
    expect(dispatches()).toHaveLength(1);

    finishHandoff();
    await vi.advanceTimersByTimeAsync(0);
    expect(release).not.toHaveBeenCalled();
    upload.close();
    upload.close();
    expect(release).toHaveBeenCalledTimes(1);
  } finally {
    finishHandoff();
    upload.close();
    vi.useRealTimers();
  }
});

it('releases an automatic batch only once when its window setup fails', () => {
  const release = vi.fn();
  const upload = new UploadWindow({ onLinks: vi.fn() }, { paths: ['/staged/image.png'], release });
  const error = new Error('upload window setup failed');
  setMenuBarVisibility.mockImplementationOnce(() => {
    throw error;
  });

  expect(() => upload.open(uploadHost('femboy'))).toThrow(error);
  expect(upload.window).toBeNull();
  upload.close();
  expect(release).toHaveBeenCalledTimes(1);
});

it('keeps a partly failed paste open across immediate retries and delivers each successful link once', async () => {
  vi.useFakeTimers();
  const onLinks = vi.fn();
  const release = vi.fn();
  const upload = new UploadWindow({ onLinks }, { paths: ['first.png', 'one.png', 'two.png', 'three.png'], release });
  try {
    upload.open(litterbox);
    const dbg = upload.window!.webContents.debugger;
    const url = 'https://litterbox.catbox.moe/resources/internals/api.php';
    const link = (id: string) => `https://litter.catbox.moe/${id}.png`;
    vi.mocked(dbg.sendCommand).mockImplementation(async (_method, params) => ({
      body: link(params.requestId),
      base64Encoded: false,
    }));
    const start = (id: string) =>
      dbg.emit('message', {}, 'Network.requestWillBeSent', {
        requestId: id,
        request: { url, method: 'POST' },
      });
    const finish = (id: string, success: boolean) => {
      dbg.emit('message', {}, 'Network.responseReceived', { requestId: id, response: { status: success ? 200 : 503 } });
      dbg.emit('message', {}, 'Network.loadingFinished', { requestId: id });
    };

    start('first');
    finish('first', true);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(upload.window!.show).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
    expect(onLinks.mock.calls).toEqual([[[link('first')]]]);
    onLinks.mockClear();

    for (const id of ['one', 'two', 'three']) start(id);
    finish('one', true);
    finish('two', false);
    finish('three', false);
    await vi.advanceTimersByTimeAsync(0);
    // Retry before links from the first requests reached the chat.
    start('two');
    finish('two', true);
    await vi.advanceTimersByTimeAsync(700);
    expect(onLinks.mock.calls).toEqual([[[link('one'), link('two')]]]);
    expect(release).not.toHaveBeenCalled();
    start('three');
    finish('three', true);
    await vi.advanceTimersByTimeAsync(700);
    expect(onLinks.mock.calls).toEqual([[[link('one'), link('two')]], [[link('three')]]]);
    expect(release).toHaveBeenCalledTimes(1);
  } finally {
    upload.close();
    vi.useRealTimers();
  }
});
