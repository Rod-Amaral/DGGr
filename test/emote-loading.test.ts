import { describe, expect, it, vi } from 'vitest';
import { parseDggEmotes } from '../src/renderer/core/emotes/dgg-provider';
import { EmoteRegistry } from '../src/renderer/core/emotes/registry';

describe('official emote loading with skin emotes', () => {
  it('reports failed official loads even when a skin supplies emotes or a previous official list is cached', async () => {
    const registry = new EmoteRegistry();
    const pepe = parseDggEmotes([{ prefix: 'PEPE' }]);
    const skinEmote = { ...pepe[0]!, prefix: 'DGGr', provider: 'skin' };
    const loadDgg = vi
      .fn<() => Promise<typeof pepe>>()
      .mockRejectedValueOnce(new Error('CDN offline'))
      .mockResolvedValueOnce(pepe)
      .mockRejectedValueOnce(new Error('CDN refresh failed'));
    registry.addProvider({ id: 'skin', load: async () => [skinEmote], stylesheets: () => [] });
    registry.addProvider({ id: 'dgg', load: loadDgg, stylesheets: () => [] });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await registry.loadAll();
      expect(registry.prefixes).toEqual(['DGGr']);
      expect(registry.hasLoadedProvider('skin')).toBe(true);
      expect(registry.hasLoadedProvider('dgg')).toBe(false);
      await registry.loadAll();
      expect(registry.prefixes).toEqual(['DGGr', 'PEPE']);
      expect(registry.hasLoadedProvider('dgg')).toBe(true);
      await registry.loadAll();
      expect(registry.prefixes).toEqual(['DGGr', 'PEPE']);
      expect(registry.hasLoadedProvider('dgg')).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });
});
