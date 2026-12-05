import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { UploadWindow } from '../src/main/upload-window';
import { uploadHost } from '../src/shared/uploads';

const { setMenuBarVisibility } = vi.hoisted(() => ({ setMenuBarVisibility: vi.fn() }));

vi.mock('electron', () => ({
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

const litterbox = uploadHost('litterbox');

function setup() {
  const upload = new UploadWindow({ onLinks: vi.fn() });
  upload.open(litterbox, { litterboxExpiry: '24h' });
  const window = upload.window!;
  const page = window.webContents;
  const select = vi.mocked(page.executeJavaScriptInIsolatedWorld);
  const load = (url = litterbox.url) => {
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
