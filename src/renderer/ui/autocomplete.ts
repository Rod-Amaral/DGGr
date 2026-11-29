// Adapted in part (autocomplete ranking) from destinygg/chat-gui by destiny.gg,
// CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). See LICENSE.md.

import type { Chat } from '../chat';
import { escapeRegex } from '../core/regex';
import { emoteElement } from './messages';
import { h } from './dom';

interface Entry {
  data: string;
  weight: number;
  isemote: boolean;
}

export interface Criteria {
  word: string;
  pre: string;
  post: string;
  startCaret: number;
  useronly: boolean;
  orig: string;
}

const MAX_RESULTS = 20;
const RESET_AFTER_MS = 15_000;

function bucketId(id: string): string {
  return (id.match(/\S/)?.[0] ?? '_').toLowerCase();
}

export function buildSearchCriteria(str: string, offset: number): Criteria {
  // DGGr accepts multiline drafts, so a line break or tab also bounds a word.
  const before = str.substring(0, offset);
  let pre = before.split(/\s/).at(-1)!;
  const post = str.substring(offset).split(/\s/, 1)[0]!;
  let startCaret = before.length - pre.length;
  let useronly = false;
  if (pre.lastIndexOf('@') === 0 || pre.lastIndexOf('>') === 0) {
    startCaret += 1;
    pre = pre.substring(1);
    useronly = true;
  }
  return { word: pre + post, pre, post, startCaret, useronly, orig: str };
}

/** Tab completion for emotes, users and commands (same ranking as the website). */
export class Autocomplete {
  private buckets = new Map<string, Map<string, Entry>>();
  results: Entry[] = [];
  criteria: Criteria | null = null;
  selected = -1;
  private resetTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly list: HTMLUListElement;

  constructor(private readonly chat: Chat) {
    this.list = chat.layout.autocomplete.querySelector('ul')!;
    this.list.addEventListener('mousedown', (e) => e.preventDefault());
    this.list.addEventListener('click', (e) => {
      const li = (e.target as HTMLElement).closest<HTMLElement>('li[data-index]');
      if (li) this.select(parseInt(li.dataset.index!, 10));
    });
  }

  add(str: string, isemote = false, weight = 1): void {
    if (!str) return;
    const id = bucketId(str);
    let bucket = this.buckets.get(id);
    if (!bucket) {
      bucket = new Map();
      this.buckets.set(id, bucket);
    }
    const existing = bucket.get(str);
    if (existing?.isemote) return;
    if (existing) {
      existing.weight = weight;
      existing.isemote = isemote;
    } else {
      bucket.set(str, { data: str, weight, isemote });
    }
  }

  remove(str: string, userOnly = false): void {
    const bucket = this.buckets.get(bucketId(str));
    const entry = bucket?.get(str);
    if (entry && (!userOnly || !entry.isemote)) bucket!.delete(str);
  }

  private sort = (a: Entry, b: Entry): number => {
    if (a.isemote !== b.isemote) return a.isemote ? -1 : 1;
    if (a.isemote && b.isemote) {
      const fa = this.chat.favoriteEmotes.has(a.data);
      const fb = this.chat.favoriteEmotes.has(b.data);
      if (fa !== fb) return fa ? -1 : 1;
    }
    if (a.weight !== b.weight) return a.weight > b.weight ? -1 : 1;
    const la = a.data.toLowerCase();
    const lb = b.data.toLowerCase();
    if (la === lb) return 0;
    return la > lb ? 1 : -1;
  };

  search(criteria: Criteria, useronly = false): void {
    this.selected = -1;
    this.results = [];
    this.criteria = criteria;
    if (criteria.word.length >= 1) {
      const bucket = this.buckets.get(bucketId(criteria.word));
      if (bucket) {
        const regex = new RegExp(`^${escapeRegex(criteria.pre)}`, 'i');
        this.results = [...bucket.values()]
          .filter((a) => (!a.isemote || !(criteria.useronly || useronly)) && regex.test(a.data))
          .sort(this.sort)
          .slice(0, MAX_RESULTS);
      }
    }
    this.render();
    this.armReset();
  }

  /** Shows the people who recently mentioned you (Tab on an empty word). */
  showMentions(criteria: Criteria, mentions: { user: string; timestamp: number }[]): void {
    this.criteria = criteria;
    this.selected = -1;
    this.results = mentions.map((m) => ({ data: m.user, isemote: false, weight: m.timestamp }));
    this.render();
    this.armReset();
  }

  reset(): void {
    this.criteria = null;
    this.results = [];
    this.selected = -1;
    this.render();
  }

  select(index: number): void {
    if (!this.criteria) return;
    this.selected = Math.min(index, this.results.length - 1);
    const result = this.results[this.selected];
    if (!result) return;
    const { orig, startCaret, word } = this.criteria;
    const pre = orig.substring(0, startCaret);
    let post = orig.substring(startCaret + word.length);
    if (!/^\s/.test(post)) post = ` ${post}`;
    const input = this.chat.layout.input;
    input.value = pre + result.data + post;
    const caret = pre.length + result.data.length + (post.startsWith(' ') ? 1 : 0);
    input.focus();
    input.setSelectionRange(caret, caret);
    this.chat.input.resize();
    this.highlightSelected();
  }

  promoteIfSelected(): void {
    const r = this.results[this.selected];
    if (this.selected >= 0 && r) r.weight = Date.now();
  }

  private armReset(): void {
    if (this.resetTimer) clearTimeout(this.resetTimer);
    this.resetTimer = setTimeout(() => this.reset(), RESET_AFTER_MS);
  }

  private render(): void {
    const has = this.results.length > 0;
    this.chat.layout.root.classList.toggle('chat-autocomplete-in', has);
    this.chat.layout.autocomplete.classList.toggle('active', has);
    this.list.replaceChildren(
      ...this.results.map((res, i) =>
        h(
          'li',
          { class: ['autocomplete-entry', i === this.selected && 'active'], dataset: { index: String(i) } },
          res.isemote
            ? h('div', { class: 'autocomplete-entry__emote' }, emoteElement(res.data, this.chat.emotes))
            : null,
          h('span', { class: 'autocomplete-entry__name' }, res.data),
        ),
      ),
    );
  }

  private highlightSelected(): void {
    const items = [...this.list.children] as HTMLElement[];
    items.forEach((el, i) => el.classList.toggle('active', i === this.selected));
    items[this.selected]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}
