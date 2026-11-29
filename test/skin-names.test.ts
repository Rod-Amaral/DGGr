// Which name style wins, for every combination of subscriber tier, moderator,
// tagged, own name and chosen person, on every built-in skin (and a few
// hand-made ones). Uses a small model of the CSS cascade over the selectors
// skinCss() writes: all name declarations are !important, so the more specific
// selector wins, then the later rule.

import { describe, expect, it } from 'vitest';
import { BUILTIN_SKINS } from '../src/renderer/core/skins/builtins';
import { nameRules, type NameRule } from '../src/renderer/core/skins/css';
import { emptySkin, type NameStyle, type Skin } from '../src/renderer/core/skins/model';
import { SubTierFlairs } from '../src/renderer/core/user';

interface Name {
  /** Classes on the message (`.msg-chat`): features, msg-tagged, msg-own. */
  msg: Set<string>;
  /** Classes on the name (`.user`): the colour flair. */
  user: Set<string>;
  username: string;
}

/** One compound selector (`.a.b[data-username="x"]:not(:where(.c, .d))`) against a set of classes. */
function compoundMatches(compound: string, classes: Set<string>, username: string): boolean {
  // Chat lines and user list rows share the rules: model a chat line.
  let rest = compound.replace(':is(.msg-chat, .user-entry)', '.msg-chat');
  const nots = [...rest.matchAll(/:not\(:where\(([^)]*)\)\)/g)];
  for (const n of nots) {
    if (n[1]!.split(',').some((c) => classes.has(c.trim().slice(1)))) return false;
    rest = rest.replace(n[0], '');
  }
  const attr = /\[data-username="([^"]+)"\]/.exec(rest);
  if (attr && attr[1] !== username) return false;
  rest = rest.replace(/\[[^\]]*\]/g, '');
  return rest
    .split('.')
    .filter(Boolean)
    .every((c) => classes.has(c));
}

/** Specificity of a selector, counting classes and attributes (:where adds none). */
function specificity(selector: string): number {
  const s = selector.replace(':is(.msg-chat, .user-entry)', '.msg-chat').replace(/:not\(:where\([^)]*\)\)/g, '');
  return (s.match(/\./g) ?? []).length + (s.match(/\[/g) ?? []).length;
}

function matches(selector: string, name: Name): boolean {
  const [msg, user] = selector.split(' > ');
  return (
    compoundMatches(msg!, new Set(['msg-chat', ...name.msg]), name.username) &&
    compoundMatches(user!, new Set(['user', ...name.user]), name.username)
  );
}

/** The rule that sets each property in the end. */
function cascade(rules: NameRule[], name: Name): Map<string, string> {
  const hits: { key: string; spec: number; order: number; decl: string[] }[] = [];
  rules.forEach((r, order) => {
    const sel = r.selectors.filter((s) => matches(s, name));
    if (sel.length) hits.push({ key: r.key, spec: Math.max(...sel.map(specificity)), order, decl: r.decl });
  });
  hits.sort((a, b) => a.spec - b.spec || a.order - b.order);
  const won = new Map<string, string>();
  for (const h of hits) {
    for (const d of h.decl) won.set(d.slice(0, d.indexOf(':')).trim(), h.key);
  }
  return won;
}

/**
 * The style that should decide a name, by the rules in docs/SKINS.md:
 * a chosen person's own style first; then a tier's or moderators' style with an
 * effect (tagging and your own name don't wipe effects); then your own name,
 * then tagged; then the tier or moderator colour; then everyone.
 */
function expectedKey(skin: Skin, name: Name, tier: number, mod: boolean): string | null {
  const has = (key: string) => {
    const s: NameStyle | undefined = key.startsWith('user:') ? skin.names.users[key.slice(5)] : undefined;
    return !!s;
  };
  if (has(`user:${name.username}`)) return `user:${name.username}`;
  const group =
    mod && skin.names.groups.mods ? 'mods' : tier && skin.names.groups[`tier${tier}`] ? `tier${tier}` : null;
  const groupStyle = group ? skin.names.groups[group]! : null;
  const dggRainbow = tier === 5 && !group && !skin.names.everyone?.color && !(mod && skin.names.groups.mods);
  if (groupStyle && groupStyle.effect !== 'none') return `group:${group}`;
  if (dggRainbow) return null; // destiny.gg's own rainbow, left alone
  if (name.msg.has('msg-own') && skin.names.self) return 'self';
  if (name.msg.has('msg-tagged') && skin.names.tagged) return 'tagged';
  if (groupStyle) return `group:${group}`;
  return skin.names.everyone ? 'everyone' : null;
}

function names(): { name: Name; tier: number; mod: boolean; label: string }[] {
  const out: { name: Name; tier: number; mod: boolean; label: string }[] = [];
  for (const tier of [0, 1, 2, 3, 4, 5]) {
    for (const mod of [false, true]) {
      for (const tagged of [false, true]) {
        for (const own of [false, true]) {
          for (const username of ['someone', 'destiny', 'mrmouton']) {
            const msg = new Set<string>();
            const user = new Set<string>();
            if (tier) {
              msg.add('subscriber').add(SubTierFlairs[tier]!);
              user.add(SubTierFlairs[tier]!); // destiny.gg colours the name by its sub flair
            }
            if (mod) msg.add('moderator');
            if (tagged) msg.add('msg-tagged').add('msg-tagged-green');
            if (own) msg.add('msg-own');
            const label = `${username} tier ${tier}${mod ? ' mod' : ''}${tagged ? ' tagged' : ''}${own ? ' own' : ''}`;
            out.push({ name: { msg, user, username }, tier, mod, label });
          }
        }
      }
    }
  }
  return out;
}

function handMadeSkins(): Skin[] {
  // Default look with only a tagged colour: destiny.gg's tier 5 rainbow must survive tagging.
  const tagOnly = emptySkin('tag-only', 'Tag only');
  tagOnly.names.tagged = { color: '#ff00ff', color2: null, effect: 'none', halo: null };
  // Everyone coloured, tagged with an effect, a plain-coloured tier 5.
  const plainFive = emptySkin('plain-five', 'Plain five');
  plainFive.names.everyone = { color: '#cccccc', color2: null, effect: 'none', halo: null };
  plainFive.names.groups.tier5 = { color: '#123456', color2: null, effect: 'none', halo: null };
  plainFive.names.tagged = { color: null, color2: null, effect: 'glow', halo: null };
  plainFive.names.self = { color: '#00ffff', color2: null, effect: 'none', halo: '#ffffff' };
  return [tagOnly, plainFive];
}

describe('name styles: who wins', () => {
  for (const skin of [...BUILTIN_SKINS, ...handMadeSkins()]) {
    it(`${skin.name}: every combination of tier, moderator, tagged, own name and chosen person`, () => {
      const rules = nameRules(skin);
      const failures: string[] = [];
      for (const { name, tier, mod, label } of names()) {
        const expected = expectedKey(skin, name, tier, mod);
        const won = cascade(rules, name);
        if (expected === null) {
          // Nothing of the skin's touches the name's look (destiny.gg's own style shows).
          if (won.size) failures.push(`${label}: expected no skin style, got ${JSON.stringify([...won])}`);
          continue;
        }
        const rule = rules.find((r) => r.key === expected || r.key === `group:${expected}` || r.key === expected)!;
        const key = rule?.key ?? expected;
        // Every property the winning style sets must come from it, so its effect stays whole.
        for (const d of rule?.decl ?? []) {
          const prop = d.slice(0, d.indexOf(':')).trim();
          if (won.get(prop) !== key) failures.push(`${label}: ${prop} from ${won.get(prop)}, expected ${key}`);
        }
      }
      expect(failures).toEqual([]);
    });
  }

  it('a tagged tier 5 sub keeps the rainbow on Matrix', () => {
    const skin = BUILTIN_SKINS.find((s) => s.id === 'matrix')!;
    const won = cascade(nameRules(skin), {
      msg: new Set(['subscriber', 'flair42', 'msg-tagged']),
      user: new Set(['flair42']),
      username: 'someone',
    });
    expect(won.get('-webkit-text-fill-color')).toBe('group:tier5');
    expect(won.get('animation')).toBe('group:tier5');
    expect(won.get('filter')).toBe('group:tier5');
  });
});
