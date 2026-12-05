import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Chat } from '../src/renderer/chat';
import { emptySkin, parseSkinText, serializeSkin, SKIN_VERSION } from '../src/renderer/core/skins/model';
import { SkinEmoteProvider, SkinManager } from '../src/renderer/ui/skins';
import { MAX_IMAGE_BYTES, MAX_SKIN_FILE_BYTES, skinFileName } from '../src/shared/skin-files';
import firstExport from './fixtures/skins/v1-3.1.0.dggr-skin.json';
import laterExport from './fixtures/skins/v1-3.1.2.dggr-skin.json';
import v2Export from './fixtures/skins/v2.dggr-skin.json';
import v2CrtExport from './fixtures/skins/v2-crt.dggr-skin.json';

function setup(stored: { id: string; json: string } | null = null, isExtraWindow = false) {
  const appendStyle = vi.fn<(style: { textContent: string }) => void>();
  vi.stubGlobal('document', {
    createElement: () => ({ appendChild() {}, setAttribute() {} }),
    createElementNS: () => ({ appendChild() {}, setAttribute() {} }),
    head: { append: appendStyle },
    body: { prepend() {}, append() {} },
    documentElement: { dataset: {} },
  });
  const cacheSkin = vi.fn();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: cacheSkin });
  vi.stubGlobal(
    'MutationObserver',
    class {
      observe() {}
    },
  );
  const save = vi.fn<(id: string, json: string) => Promise<boolean>>().mockResolvedValue(true);
  const remove = vi.fn<(id: string) => Promise<boolean>>().mockResolvedValue(true);
  const list = vi.fn<() => Promise<string[]>>().mockResolvedValue(stored ? [stored.json] : []);
  const onSkinsChanged = vi.fn<(listener: () => void) => void>();
  const exportFile = vi.fn<(name: string, json: string) => Promise<boolean>>().mockResolvedValue(true);
  const setSkin = vi.fn();
  const onPrefsChanged = vi.fn<(listener: (prefs: { skin: string }) => void) => void>();
  const error = vi.fn();
  const chat = {
    isExtraWindow,
    layout: { output: {} },
    bridge: {
      skins: { save, remove, exportFile, list, onChanged: onSkinsChanged },
      prefs: { setSkin, set: vi.fn(), get: async () => ({ skin: stored?.id }), onChanged: onPrefsChanged },
    },
    onSkinEmotesChanged: vi.fn(),
    error,
  } as unknown as Chat;
  const emotes = new SkinEmoteProvider();
  return {
    skins: new SkinManager(chat, emotes),
    css: () => appendStyle.mock.calls[0][0].textContent,
    emotes,
    save,
    remove,
    list,
    onSkinsChanged,
    exportFile,
    setSkin,
    onPrefsChanged,
    cacheSkin,
    error,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('selecting newly saved skins', () => {
  it.each(['create', 'duplicate', 'import'] as const)(
    'keeps the previous skin when a %s write fails',
    async (action) => {
      const { skins, save, setSkin, error } = setup();
      save.mockResolvedValue(false);
      const previous = skins.active;
      const count = skins.all.length;
      if (action === 'import') {
        expect(await skins.importText(serializeSkin(emptySkin('example', 'Imported')))).toHaveProperty('error');
      } else {
        expect(await (action === 'create' ? skins.create() : skins.duplicate(previous.id))).toBeNull();
      }
      expect(skins.active).toBe(previous);
      expect(skins.all).toHaveLength(count);
      expect(setSkin).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledOnce();
    },
  );

  it('previews an edit to a built-in without selecting an unsaved copy and restores it on failure', async () => {
    const { skins, save, setSkin } = setup();
    save.mockResolvedValue(false);
    const previous = skins.active;
    const count = skins.all.length;
    await skins.update((skin) => (skin.colors.accent = '#123456'), false);
    expect(save).not.toHaveBeenCalled();
    expect(skins.active).toBe(previous);
    expect(await skins.update((skin) => (skin.colors.accent = '#234567'))).toMatchObject({ ok: false });
    expect(skins.active).toBe(previous);
    expect(skins.all).toHaveLength(count);
    expect(setSkin).not.toHaveBeenCalled();
  });

  it('writes rapid edits to one copy and selects it only when the latest write has finished', async () => {
    const { skins, save, setSkin } = setup();
    let finish!: (saved: boolean) => void;
    save.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const count = skins.all.length;
    const first = skins.update((skin) => (skin.colors.accent = '#123456'));
    const second = skins.update((skin) => (skin.colors.accent = '#234567'));
    expect(save).toHaveBeenCalledTimes(1);
    expect(setSkin).not.toHaveBeenCalled();
    expect(skins.all).toHaveLength(count);
    finish(true);
    const results = await Promise.all([first, second]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(save.mock.calls.map(([id]) => id)).toEqual([skins.active.id, skins.active.id]);
    expect(skins.active.colors.accent).toBe('#234567');
    expect(skins.all).toHaveLength(count + 1);
    expect(setSkin).toHaveBeenCalledExactlyOnceWith(skins.active.id);
  });

  it.each([
    { window: 'main', extra: false },
    { window: 'extra', extra: true },
  ])('keeps an edited copy selected in the $window window after the skin files change', async ({ extra }) => {
    vi.useFakeTimers();
    const { skins, save, setSkin, list, onSkinsChanged } = setup(null, extra);
    await skins.load();
    await skins.update((skin) => (skin.colors.accent = '#123456'));
    const [[id, json]] = save.mock.calls;
    expect(skins.active.id).toBe(id);
    expect(setSkin.mock.calls).toEqual(extra ? [] : [[id]]);

    const changed = { ...JSON.parse(json), colors: { accent: '#654321' } };
    list.mockResolvedValue([JSON.stringify(changed)]);
    onSkinsChanged.mock.lastCall![0]();
    await vi.runAllTimersAsync();
    expect(skins.active.id).toBe(id);
    expect(skins.active.colors.accent).toBe('#654321');
    expect(setSkin.mock.calls).toEqual(extra ? [] : [[id]]);
  });

  it('keeps a more recent selection when a new skin finishes saving', async () => {
    const { skins, save, setSkin } = setup();
    let finish!: (saved: boolean) => void;
    save.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = skins.create();
    skins.activate('teto');
    finish(true);
    const saved = await pending;
    expect(saved).not.toBeNull();
    expect(skins.get(saved!.id)).toBe(saved);
    expect(skins.active.id).toBe('teto');
    expect(setSkin).toHaveBeenCalledExactlyOnceWith('teto');
  });

  it('keeps rapid menu selections while old preference snapshots arrive', async () => {
    const { skins, save, setSkin, onPrefsChanged } = setup({ id: v2Export.id, json: JSON.stringify(v2Export) });
    await skins.load();
    skins.activate('teto');
    skins.activate(v2Export.id);
    expect(setSkin.mock.calls).toEqual([['teto'], [v2Export.id]]);
    for (const [listener] of onPrefsChanged.mock.calls) listener({ skin: 'teto' });

    await skins.update((skin) => (skin.colors.accent = '#123456'));
    expect(skins.active.id).toBe(v2Export.id);
    expect(save.mock.lastCall?.[0]).toBe(v2Export.id);
  });
});

describe('previewing skin edits', () => {
  it.each(['built-in', 'installed'])(
    'keeps a provisional change out of the %s skin and its saved file',
    async (kind) => {
      const { skins, save, cacheSkin } = setup();
      if (kind === 'installed') await skins.create();
      const { id, colors } = skins.active;
      const originalAccent = colors.accent;
      save.mockClear();
      cacheSkin.mockClear();

      for (const shade of ['#123456', '#234567', '#345678']) {
        await skins.update((skin) => (skin.colors.accent = shade), false);
      }
      expect(skins.active.colors.accent).toBe(originalAccent);
      expect(save).not.toHaveBeenCalled();
      expect(cacheSkin).not.toHaveBeenCalled();

      skins.activate('teto');
      skins.activate(id);
      expect(skins.active.colors.accent).toBe(originalAccent);
      await skins.update((skin) => (skin.colors.accent = '#456789'), false);
      await skins.update((skin) => (skin.text.font = 'mono'));
      const [savedId, json] = save.mock.lastCall!;
      const reopened = setup({ id: savedId, json });
      await reopened.skins.load();
      expect(reopened.skins.active.colors.accent).toBe(originalAccent);
      expect(reopened.skins.active.text.font).toBe('mono');
    },
  );

  it('saves the value supplied when a preview is committed', async () => {
    const { skins, save } = setup();
    await skins.create();
    await skins.update((skin) => (skin.colors.accent = '#123456'), false);
    await skins.update((skin) => (skin.colors.accent = '#234567'));

    expect(skins.active.colors.accent).toBe('#234567');
    expect(JSON.parse(save.mock.lastCall![1]).colors.accent).toBe('#234567');
  });

  it('restores the committed preview when a provisional change is abandoned during the first save', async () => {
    const { skins, save, css } = setup();
    let finish!: (saved: boolean) => void;
    save.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = skins.update((skin) => (skin.colors.accent = '#123456'));
    await skins.update((skin) => (skin.colors.accent = '#234567'), false);
    expect(css()).toContain('--accent: #234567');

    skins.discardPreview();
    expect(css()).toContain('--accent: #123456');
    expect(skins.active.id).toBe('default');
    finish(true);
    expect(await pending).toMatchObject({ ok: true });
    expect(skins.active.colors.accent).toBe('#123456');
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe('deleting installed skins', () => {
  it.each([false, new Error('The skin file is locked')])(
    'keeps a skin after a failed delete (%s) and retries',
    async (failure) => {
      const { skins, remove, setSkin } = setup({ id: v2Export.id, json: JSON.stringify(v2Export) });
      if (failure instanceof Error) remove.mockRejectedValueOnce(failure);
      else remove.mockResolvedValueOnce(failure);
      await skins.load();

      expect(await skins.remove(v2Export.id)).toBe(false);
      expect(skins.active.id).toBe(v2Export.id);
      expect(skins.get(v2Export.id)).toBe(skins.active);
      expect(setSkin).not.toHaveBeenCalled();

      expect(await skins.remove(v2Export.id)).toBe(true);
      expect(skins.active.id).toBe('default');
      expect(skins.get(v2Export.id)).toBeUndefined();
      expect(setSkin).toHaveBeenCalledExactlyOnceWith('default');
      expect(remove.mock.calls).toEqual([[v2Export.id], [v2Export.id]]);
    },
  );

  it('keeps a newer selection and prevents a pending delete from racing with edits', async () => {
    const { skins, remove, save, setSkin } = setup({ id: v2Export.id, json: JSON.stringify(v2Export) });
    await skins.load();
    let finish!: (removed: boolean) => void;
    remove.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );

    const pending = skins.remove(v2Export.id);
    expect(skins.active.id).toBe(v2Export.id);
    expect(await skins.update((skin) => (skin.colors.accent = '#123456'))).toEqual({ ok: false });
    skins.rename(v2Export.id, 'Renamed');
    expect(save).not.toHaveBeenCalled();
    skins.activate('teto');
    finish(true);

    expect(await pending).toBe(true);
    expect(skins.get(v2Export.id)).toBeUndefined();
    expect(skins.active.id).toBe('teto');
    expect(setSkin).toHaveBeenCalledExactlyOnceWith('teto');
  });
});

describe('switching between installed skin emotes', () => {
  it('switches artwork and dimensions for two imports of the same emote code at the same file size', async () => {
    const { skins, emotes } = setup();
    const lantern = firstExport.emotes[0];
    const prefix = 'data:image/gif;base64,';
    const recolored = Buffer.from(lantern.image.slice(prefix.length), 'base64');
    recolored[22] = 0; // Turn off transparency so the single pixel uses its palette colour.
    const originalImage = prefix + recolored.toString('base64');
    recolored[13] = 127; // Change a palette entry without changing the size of the GIF.
    const image = prefix + recolored.toString('base64');
    expect(image).toHaveLength(originalImage.length);

    const original = await skins.importText(
      JSON.stringify({ ...firstExport, emotes: [{ ...lantern, image: originalImage }] }),
    );
    if ('error' in original) throw new Error(original.error);
    const alternate = await skins.importText(
      JSON.stringify({ ...firstExport, name: 'Edited lantern', emotes: [{ ...lantern, image, height: 25 }] }),
    );
    if ('error' in alternate) throw new Error(alternate.error);

    for (const skin of [alternate.skin, original.skin, alternate.skin]) {
      if (skins.active.id !== skin.id) skins.activate(skin.id);
      const [emote] = skin.emotes;
      expect(emotes.emotes).toMatchObject([
        {
          prefix: emote.prefix,
          creator: `${skin.name} skin`,
          image: { url: emote.image, width: emote.width, height: emote.height },
        },
      ]);
    }
  });
});

// The v1 files came from the serializers in the two release tags. Keep the originals when adding new fixtures.
// v2-crt: the CRT screen background and the emote tint, added under file version 2.
const skinExports = [firstExport, laterExport, v2Export, v2CrtExport];

describe('skin file compatibility', () => {
  it('keeps a test export for every file format', () => {
    expect(new Set(skinExports.map((skin) => skin.version))).toEqual(
      new Set(Array.from({ length: SKIN_VERSION }, (_, i) => i + 1)),
    );
  });

  it('fits a v1 export just below the byte limit after adding new defaults', () => {
    const prefix = 'data:image/gif;base64,';
    const gif = Buffer.from(firstExport.background.image.slice(prefix.length), 'base64');
    // Pad a real GIF with complete one-byte comment extensions before its trailer.
    const comment = Buffer.from([0x21, 0xfe, 1, 0x41, 0]);
    function gifOfAtMost(bytes: number): string {
      const comments = Buffer.alloc(Math.floor((bytes - gif.length) / comment.length) * comment.length, comment);
      return prefix + Buffer.concat([gif.subarray(0, -1), comments, gif.subarray(-1)]).toString('base64');
    }
    const image = gifOfAtMost(MAX_IMAGE_BYTES.emote);
    const emotes = Array.from({ length: 12 }, (_, i) => ({ ...firstExport.emotes[0], prefix: `Dot${i}`, image }));
    const legacy = { ...firstExport, author: '林'.repeat(40), emotes };
    const last = emotes[emotes.length - 1];
    last.image = prefix;
    const space = MAX_SKIN_FILE_BYTES - Buffer.byteLength(JSON.stringify(legacy, null, 1));
    last.image = gifOfAtMost(Math.floor(space / 4) * 3);
    const json = JSON.stringify(legacy, null, 1);
    expect(Buffer.byteLength(json)).toBeLessThanOrEqual(MAX_SKIN_FILE_BYTES);
    const parsed = parseSkinText(json);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.dropped).toEqual([]);
    const formatted = JSON.stringify(parsed.skin, null, 1);
    expect(formatted.length).toBeLessThan(MAX_SKIN_FILE_BYTES);
    expect(Buffer.byteLength(formatted)).toBeGreaterThan(MAX_SKIN_FILE_BYTES);
    const exported = serializeSkin(parsed.skin);
    expect(Buffer.byteLength(exported)).toBeLessThanOrEqual(MAX_SKIN_FILE_BYTES);
    expect(JSON.parse(exported)).toEqual(parsed.skin);
  });

  it('keeps the reset target when importing an export made from a built-in skin', async () => {
    const { skins } = setup();
    const imported = await skins.importText(
      JSON.stringify({ ...firstExport, id: 'matrix', name: 'Matrix', base: null }),
    );
    if ('error' in imported) throw new Error(imported.error);
    expect(imported.skin.id).not.toBe('matrix');
    expect(imported.skin.base).toBe('matrix');
    await skins.resetSection('colors');
    expect(skins.active.colors).toEqual(skins.get('matrix')!.colors);
  });

  describe.each(skinExports)('$name', (legacy) => {
    // v3.1.0 didn't store an emote preference. v3.1.2 could explicitly request images even in file format 1.
    // Files before the emote tint keep their emotes in colour.
    const expected = {
      ...legacy,
      version: SKIN_VERSION,
      text: { emotesAsText: null, emoteTint: null, ...legacy.text },
    };

    it('keeps the current format through import, export, restart and a second import', async () => {
      const { skins, save, exportFile } = setup();
      const imported = await skins.importText(JSON.stringify(legacy));
      if ('error' in imported) throw new Error(imported.error);
      expect(imported.dropped).toEqual([]);
      expect(imported.skin.id).not.toBe(legacy.id);
      const copy = { ...expected, id: imported.skin.id };
      expect(skins.active).toEqual(copy);
      const [[savedId, savedJson]] = save.mock.calls;
      expect(savedId).toBe(copy.id);
      expect(JSON.parse(savedJson)).toEqual(copy);
      expect(await skins.exportSkin(savedId)).toBe(true);
      const [[filename, exportedJson]] = exportFile.mock.calls;
      expect(filename).toBe(skinFileName(copy.name));
      expect(exportedJson).toBe(savedJson);
      const reopened = setup({ id: savedId, json: exportedJson });
      await reopened.skins.load();
      expect(await reopened.skins.exportSkin(savedId)).toBe(true);
      expect(reopened.exportFile).toHaveBeenCalledExactlyOnceWith(filename, exportedJson);

      const otherDevice = setup();
      const reimported = await otherDevice.skins.importText(exportedJson);
      if ('error' in reimported) throw new Error(reimported.error);
      expect(reimported.dropped).toEqual([]);
      expect(reimported.skin.id).not.toBe(savedId);
      expect(await otherDevice.skins.exportSkin(reimported.skin.id)).toBe(true);
      const [[secondFilename, secondJson]] = otherDevice.exportFile.mock.calls;
      expect(secondFilename).toBe(filename);
      expect(JSON.parse(secondJson)).toEqual({ ...JSON.parse(exportedJson), id: reimported.skin.id });
    });

    it('restores a previously installed skin by its original ID and exports the upgrade', async () => {
      const { skins, exportFile } = setup({ id: legacy.id, json: JSON.stringify(legacy) });
      await skins.load();
      expect(skins.active).toEqual(expected);
      expect(await skins.exportSkin(legacy.id)).toBe(true);
      expect(JSON.parse(exportFile.mock.calls[0][1])).toEqual(expected);
    });
  });
});
