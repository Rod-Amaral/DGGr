import { describe, expect, it } from 'vitest';
import { parseWindowSettings } from '../src/main/window-settings';

describe('desktop window settings', () => {
  it.each(['null', '[]', 'not json', '{"bounds":null}'])('uses safe defaults for %s', (json) => {
    expect(parseWindowSettings(json)).toMatchObject({
      bounds: { width: 440, height: 860 },
      zoomFactor: 1,
      closeToTray: true,
    });
  });

  it('falls back per field while keeping valid desktop choices', () => {
    const settings = parseWindowSettings(
      JSON.stringify({
        bounds: { x: -1980, y: '10', width: 710, height: -4 },
        zoomFactor: '1.2',
        closeToTray: 'false',
        notifyMentions: false,
        notifyWhispers: null,
        alwaysOnTop: true,
        hideMenuBar: 'true',
        uploadHost: 'litterbox',
        litterboxExpiry: '72h',
        skin: 'skin-42',
        emotesAsText: true,
        releaseNotified: 'v3.2.1',
      }),
    );
    expect(settings).toMatchObject({
      zoomFactor: 1,
      closeToTray: true,
      notifyMentions: false,
      notifyWhispers: true,
      alwaysOnTop: true,
      hideMenuBar: false,
      uploadHost: 'litterbox',
      litterboxExpiry: '72h',
      skin: 'skin-42',
      emotesAsText: true,
      releaseNotified: 'v3.2.1',
    });
    expect(settings.bounds).toEqual({ x: -1980, width: 710, height: 860 });
  });

  it('keeps valid geometry, zoom, and false preferences from existing profiles', () => {
    const settings = parseWindowSettings(
      '{"bounds":{"x":-1280,"y":50,"width":440,"height":650},"zoomFactor":1.2,"closeToTray":false,"maximized":true}',
    );
    expect(settings.bounds).toEqual({ x: -1280, y: 50, width: 440, height: 650 });
    expect(settings.zoomFactor).toBe(1.2);
    expect(settings.closeToTray).toBe(false);
    expect(settings.maximized).toBe(true);
  });
});
