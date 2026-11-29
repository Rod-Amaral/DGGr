import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Chat } from '../src/renderer/chat';
import { emptySkin, serializeSkin } from '../src/renderer/core/skins/model';
import { SkinEmoteProvider, SkinManager } from '../src/renderer/ui/skins';

function setup() {
  vi.stubGlobal('document', {
    createElement: () => ({ appendChild() {}, setAttribute() {} }),
    head: { append() {} },
    body: { prepend() {} },
    documentElement: { dataset: {} },
  });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal(
    'MutationObserver',
    class {
      observe() {}
    },
  );
  const save = vi.fn<(id: string, json: string) => Promise<boolean>>().mockResolvedValue(true);
  const setSkin = vi.fn();
  const error = vi.fn();
  const chat = {
    layout: { output: {} },
    bridge: { skins: { save }, prefs: { setSkin, set: vi.fn() } },
    onSkinEmotesChanged: vi.fn(),
    error,
  } as unknown as Chat;
  return { skins: new SkinManager(chat, new SkinEmoteProvider()), save, setSkin, error };
}

describe('selecting newly saved skins', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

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
});
