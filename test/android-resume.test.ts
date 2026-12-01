import { describe, expect, it } from 'vitest';
import { reconnectOnReturn, SILENT_SOCKET_MS } from '../src/android/resume';

describe('Android: reconnecting when the app comes back', () => {
  it('reconnects when the connection was closed for the background', () => {
    expect(reconnectOnReturn({ wasPaused: true, connected: false, connecting: false })).toBe(true);
    // Even if a (refused) attempt looks like it's on its way: a page rebuilt in the background.
    expect(reconnectOnReturn({ wasPaused: true, connected: false, connecting: true })).toBe(true);
  });

  it('reconnects when the connection dropped and waits for a retry', () => {
    expect(reconnectOnReturn({ connected: false, connecting: false })).toBe(true);
  });

  it('leaves a connection that is on its way alone', () => {
    expect(reconnectOnReturn({ connected: false, connecting: true })).toBe(false);
  });

  it('keeps a live connection', () => {
    expect(reconnectOnReturn({ connected: true, connecting: false })).toBe(false);
    expect(reconnectOnReturn({ connected: true, connecting: false, silentMs: 2_000 })).toBe(false);
    expect(reconnectOnReturn({ connected: true, connecting: false, silentMs: SILENT_SOCKET_MS - 1 })).toBe(false);
  });

  it('replaces a connection that went silent while the phone slept', () => {
    expect(reconnectOnReturn({ connected: true, connecting: false, silentMs: SILENT_SOCKET_MS })).toBe(true);
    expect(reconnectOnReturn({ connected: true, connecting: false, silentMs: 3 * 3600_000 })).toBe(true);
  });
});
