import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { UploadWindow } from '../src/main/upload-window';
import { uploadHost } from '../src/shared/uploads';

vi.mock('electron', () => ({
  BrowserWindow: class extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      id: 1,
      getURL: vi.fn(() => ''),
      loadURL: vi.fn(async () => {}),
      executeJavaScriptInIsolatedWorld: vi.fn(async () => {}),
      debugger: Object.assign(new EventEmitter(), { attach: vi.fn(), sendCommand: vi.fn(async () => {}) }),
    });
    setMenuBarVisibility = vi.fn();
    isDestroyed = vi.fn(() => false);
    isMinimized = vi.fn(() => false);
    show = vi.fn();
    focus = vi.fn();
    close(): void {
      this.emit('closed');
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
