// Adapted in part (Vestaboard character map) from destinygg/chat-gui by destiny.gg,
// CC BY-SA 3.0 (https://creativecommons.org/licenses/by-sa/3.0/). See LICENSE.md.

import md5 from 'md5';
import {
  kickEmoteUrl,
  kickMessageExpiry,
  isKickChannel,
  SOURCE_LABELS,
  type ChatSourceId,
  type ExternalChatMessage,
} from '../../shared/external-chats';
import type { ClientConfig } from '../../shared/ipc';
import type { EmoteRegistry } from '../core/emotes/registry';
import type { FlairRegistry } from '../core/flairs';
import { formatText, type Token } from '../core/text/tokenize';
import { formatFull, toTime, type Dayjs } from '../core/time';
import { ChatUser, SubTierFlairs } from '../core/user';
import { h, icon, safeHref } from './dom';

export type MessageType =
  | 'STATUS'
  | 'ERROR'
  | 'INFO'
  | 'COMMAND'
  | 'BROADCAST'
  | 'UI'
  | 'USER'
  | 'EMOTE'
  | 'PINNED'
  | 'SUBSCRIPTION'
  | 'GIFTSUB'
  | 'MASSGIFT'
  | 'DONATION'
  | 'XPOST'
  | 'SPOTLIGHT'
  | 'DEATH'
  | 'VESTABOARD_LEAD'
  | 'VESTABOARD_HOURLY'
  | 'VESTABOARD_RESET'
  /** A line from Kick or YouTube (power-user chats). */
  | 'EXTERNAL';

/** What a message needs from the chat to draw itself. */
export interface RenderContext {
  emotes: EmoteRegistry;
  flairs: FlairRegistry;
  self: ChatUser;
  config: ClientConfig;
  timeFormat: string;
  setting(key: string): unknown;
  hasModPowers(): boolean;
}

export function messageHash(timestamp: number, userId: number | null | undefined, message: string): string {
  return md5(`${timestamp}${userId ?? ''}${message}`);
}

// ---------------------------------------------------------------------------
// Shared building blocks
// ---------------------------------------------------------------------------

export function renderTokens(tokens: Token[], ctx: RenderContext): Node[] {
  const nodes: Node[] = [];
  for (const t of tokens) {
    switch (t.t) {
      case 'text':
        nodes.push(document.createTextNode(t.v));
        break;
      case 'emote':
        nodes.push(emoteElement(t.prefix, ctx.emotes));
        break;
      case 'link': {
        const href = safeHref(t.href);
        if (!href) {
          nodes.push(document.createTextNode(t.label));
          break;
        }
        nodes.push(
          h(
            'a',
            { class: ['externallink', t.cls], href, target: '_blank', rel: 'nofollow noopener noreferrer' },
            t.label,
          ),
        );
        if (t.embed) {
          nodes.push(
            h(
              'a',
              { class: 'embed-button', href: t.embed, target: '_blank', title: 'Open on Bigscreen', rel: 'noopener' },
              icon('tv'),
            ),
          );
        }
        break;
      }
      case 'hashlink':
        nodes.push(
          h(
            'a',
            { class: ['externallink', 'bookmarklink', t.cls], href: t.href, target: '_blank', rel: 'noopener' },
            t.label,
          ),
        );
        break;
      case 'mention':
        if (t.at) nodes.push(document.createTextNode('@'));
        nodes.push(h('span', { class: 'chat-user' }, t.nick));
        break;
    }
  }
  return nodes;
}

/** An emote as the dgg stylesheet expects it: `.emote.<prefix>` with the code as text. */
export function emoteElement(prefix: string, emotes: EmoteRegistry, tag: 'div' | 'span' = 'div'): HTMLElement {
  const emote = emotes.get(prefix);
  const el = h(tag, { class: 'emote', title: prefix, dataset: { emote: prefix } }, prefix);
  el.classList.add(prefix);
  if (emote && emote.render === 'image' && emote.image) {
    el.classList.add('emote-img');
    el.style.backgroundImage = `url(${JSON.stringify(emote.image.url)})`;
    el.style.width = `${emote.image.width}px`;
    el.style.height = `${emote.image.height}px`;
  }
  return el;
}

export function flairIcons(user: ChatUser, ctx: RenderContext): HTMLElement | null {
  const flairs = ctx.flairs.forUser(user);
  if (flairs.length === 0) return null;
  return h(
    'span',
    { class: 'features' },
    flairs.map((f) => h('i', { class: ['flair', f.name], title: f.label, dataset: { flair: f.name } })),
  );
}

export function usernameElement(user: ChatUser, ctx: RenderContext, title = ''): HTMLElement {
  const color = ctx.flairs.colorFlair(user);
  return h('a', { class: ['user', color?.name], title: title || undefined }, user.displayName);
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgShape(tag: string, attrs: Record<string, string>): SVGElement {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

/**
 * The 1:1 mark in front of a message saying which chat it came from, shown only
 * while more than one chat is on (`.chat-multi-source`, app.css).
 * - destiny.gg: its own icon, loaded at runtime by the stylesheet (AGENTS.md
 *   rule 6: none of destiny.gg's assets are copied into the repo).
 * - Kick: an original "K" mark. Kick's terms (§3) don't allow its logo without permission.
 * - YouTube: the YouTube icon, as its brand guidelines allow for pointing at YouTube content.
 */
export function sourceIcon(source: ChatSourceId | 'all'): HTMLElement {
  // "All": DGGr's own icon, for a line sent to every chat at once.
  if (source === 'all') {
    return h('img', {
      class: 'source-icon source-icon-all',
      src: 'assets/icon.png',
      alt: 'All chats',
      title: 'All chats',
    });
  }
  const el = h('span', {
    class: ['source-icon', `source-icon-${source}`],
    title: SOURCE_LABELS[source],
    role: 'img',
    'aria-label': SOURCE_LABELS[source],
  });
  if (source === 'dgg') return el;
  const svg = svgShape('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' });
  if (source === 'kick') {
    svg.append(
      svgShape('rect', { width: '16', height: '16', rx: '3.5', fill: '#53fc18' }),
      svgShape('path', {
        d: 'M5.5 3.5v9M5.5 8l4.5-4.5M7.2 6.6l3.3 5.9',
        fill: 'none',
        stroke: '#0b0e0f',
        'stroke-width': '2.2',
        'stroke-linecap': 'square',
      }),
    );
  } else {
    svg.append(
      svgShape('rect', { y: '2.5', width: '16', height: '11', rx: '3', fill: '#ff0000' }),
      svgShape('path', { d: 'M6.4 5.3v5.4L11 8z', fill: '#ffffff' }),
    );
  }
  el.append(svg);
  return el;
}

function profilePhoto(user: ChatUser | null, ctx: RenderContext): HTMLElement | null {
  const src = user?.photo ? ctx.config.profilePhotos[user.photo] : null;
  return src ? h('img', { class: 'profile-photo', src, alt: '' }) : null;
}

// ---------------------------------------------------------------------------
// Base message
// ---------------------------------------------------------------------------

export class ChatMessage {
  el!: HTMLElement;
  timestamp: Dayjs;
  md5 = '';
  user: ChatUser | null = null;
  continued = false;
  ignored = false;
  censorType: number | null = null;
  highlighted = false;
  isown = false;
  tag: string | null = null;
  title = '';
  slashme = false;
  mentioned: string[] = [];
  historical = false;
  target: string | null = null;
  spotlightKey: string | null = null;
  failed = false;

  constructor(
    public message: string,
    timestamp: number | string | null = null,
    public type: MessageType = 'UI',
    /** Extra DOM content for system messages (e.g. links). */
    public rich: Node[] | null = null,
  ) {
    this.timestamp = toTime(timestamp);
    this.generateHash();
  }

  generateHash(): void {
    this.md5 = messageHash(this.timestamp.valueOf(), this.user?.id, this.message);
  }

  protected wrapClasses(extra: (string | false | null | undefined)[] = []): string[] {
    return ['msg-chat', `msg-${this.type.toLowerCase()}`, ...extra.filter((c): c is string => !!c)];
  }

  buildTime(ctx: RenderContext): HTMLElement {
    return h(
      'time',
      {
        class: 'time',
        title: formatFull(this.timestamp),
        dataset: { unixtimestamp: String(this.timestamp.valueOf()) },
      },
      this.timestamp.format(ctx.timeFormat),
    );
  }

  /** Body text (`span.text`), formatted unless the message is a system line. */
  buildText(ctx: RenderContext, formatted: boolean): HTMLElement {
    const text = h('span', { class: 'text' });
    if (this.rich) {
      text.append(...this.rich);
      return text;
    }
    const raw = this.message.substring(0, 4).toLowerCase() === '/me ' ? this.message.substring(4) : this.message;
    if (!formatted) {
      text.textContent = raw;
      return text;
    }
    const usable = ctx.emotes.usableBy(this.user);
    const result = formatText(raw, {
      emotes: usable,
      mentioned: this.mentioned,
      showEntireUrl: ctx.setting('showentireurl') === true,
      censorBadWords: ctx.setting('censorbadwords') === true,
      dggOrigin: ctx.config.dggOrigin,
    });
    const nodes = renderTokens(result.tokens, ctx);
    const special = this.user && (this.user.isSubscriber() || this.user.isPrivileged());
    if (special && result.greentext) text.append(h('span', { class: 'greentext' }, nodes));
    else if (special && result.sus) text.append(h('span', { class: 'sus' }, nodes));
    else text.append(...nodes);
    return text;
  }

  render(ctx: RenderContext): HTMLElement {
    return h('div', { class: this.wrapClasses() }, this.buildTime(ctx), ' ', this.buildText(ctx, false));
  }

  afterRender(_ctx: RenderContext): void {}

  updateTimeFormat(ctx: RenderContext): void {
    const time = this.el?.querySelector(':scope > time, .event-top time');
    if (time) time.textContent = this.timestamp.format(ctx.timeFormat);
  }

  hide(shouldHide = true): void {
    if (this.el) this.el.style.display = shouldHide ? 'none' : '';
  }

  /** 0 = remove, 1 = show as <censored>, 2 = leave as is. */
  censor(censorType: number): void {
    switch (censorType) {
      case 0:
        this.el.classList.remove('censored');
        this.hide();
        break;
      case 1:
        this.el.classList.add('censored');
        this.hide(this.ignored);
        break;
      case 2:
        this.el.classList.remove('censored');
        this.hide(this.ignored);
        break;
      default:
        break;
    }
    this.censorType = censorType;
  }

  ignore(shouldIgnore = true): void {
    this.hide(this.censorType === 0 || shouldIgnore);
    this.ignored = shouldIgnore;
  }

  get moderated(): boolean {
    return this.censorType !== null;
  }

  highlight(should = true): void {
    this.highlighted = should;
    this.el?.classList.toggle('msg-highlight', should);
  }

  setOwnMessage(isOwn: boolean): void {
    this.isown = isOwn;
    this.el?.classList.toggle('msg-own', isOwn);
  }

  setTag(newTag: string | null | undefined): void {
    if (this.tag) this.el.classList.remove('msg-tagged', `msg-tagged-${this.tag}`);
    if (newTag) this.el.classList.add('msg-tagged', `msg-tagged-${newTag}`);
    this.tag = newTag ?? null;
  }

  setTagTitle(title: string): void {
    const user = this.el?.querySelector('.user');
    if (user) {
      if (title) user.setAttribute('title', title);
      else user.removeAttribute('title');
    }
    this.title = title;
  }

  setWatching(self: ChatUser): void {
    if (!this.user) return;
    this.el?.classList.toggle('watching-same', !!this.user.watching && self.equalWatching(this.user.watching));
  }

  setContinued(isContinued: boolean): void {
    this.continued = isContinued;
    this.el?.classList.toggle('msg-continue', isContinued);
    const ctrl = this.el?.querySelector(':scope > .ctrl');
    if (ctrl && !this.target) ctrl.textContent = isContinued || this.slashme ? '' : ': ';
  }

  setSpotlight(key: string | null, by?: string): void {
    this.spotlightKey = key;
    if (!this.el) return;
    this.el.classList.toggle('msg-spotlighted', !!key);
    let badge = this.el.querySelector(':scope > .spotlight-badge');
    if (key) {
      this.el.dataset.spotlightKey = key;
      if (!badge) {
        badge = h('span', { class: 'spotlight-badge' }, icon('spotlight'));
        this.el.prepend(badge);
      }
      badge.setAttribute('title', by ? `Spotlighted by ${by}` : 'Spotlighted');
    } else {
      delete this.el.dataset.spotlightKey;
      badge?.remove();
    }
  }

  setFailed(): void {
    this.failed = true;
    this.el?.classList.add('msg-failed');
    this.el?.setAttribute('title', 'Not delivered');
  }

  remove(): void {
    this.el?.remove();
  }
}

/** A status/info/error/command line. Plain text, optionally with safe links. */
export class SystemMessage extends ChatMessage {}

// ---------------------------------------------------------------------------
// User messages
// ---------------------------------------------------------------------------

export class UserMessage extends ChatMessage {
  /** Sent to every chat at once ("All"): one line, with DGGr's icon (chat.ts). */
  allChats = false;
  /** A public MSG received from destiny.gg, including an acknowledged local echo. */
  publicChatLine = false;
  id: string | number | null = null;

  constructor(message: string, user: ChatUser, timestamp: number | string | null = null, type: MessageType = 'USER') {
    super(message, timestamp, type);
    this.user = user;
    this.generateHash();
  }

  override render(ctx: RenderContext): HTMLElement {
    const user = this.user!;
    const classes = this.wrapClasses([
      ...user.features,
      this.isown && 'msg-own',
      this.publicChatLine && 'msg-public-report',
      this.slashme && 'msg-me',
      this.historical && 'msg-historical',
      this.highlighted && 'msg-highlight',
      this.continued && !this.target && 'msg-continue',
      this.tag && 'msg-tagged',
      this.tag && `msg-tagged-${this.tag}`,
      this.target && 'msg-whisper',
      !!user.watching && ctx.self.equalWatching(user.watching) && 'watching-same',
    ]);
    const dataset: Record<string, string | undefined> = {};
    if (user.username) dataset.username = user.username;
    if (this.mentioned.length) dataset.mentioned = this.mentioned.join(' ').toLowerCase();
    if (this.id !== null) dataset.id = String(this.id);

    let ctrl = ': ';
    if (this.target) ctrl = ' whispered: ';
    else if (this.slashme || this.continued) ctrl = '';

    const features = flairIcons(user, ctx);
    const el = h(
      'div',
      { class: classes, dataset },
      this.buildTime(ctx),
      ' ',
      sourceIcon(this.allChats ? 'all' : 'dgg'),
      features,
      usernameElement(user, ctx, this.title),
      h('span', { class: 'ctrl' }, ctrl),
      ' ',
      this.buildText(ctx, true),
    );
    if (this.type === 'USER' && !this.target && !this.historical) {
      el.append(
        h('button', { class: 'message-actions-trigger', title: 'Message actions', type: 'button' }, icon('more')),
      );
    }
    return el;
  }
}

export class DeathMessage extends UserMessage {
  constructor(message: string, user: ChatUser, timestamp: number | string | null = null) {
    super(message, user, timestamp, 'DEATH');
    this.slashme = true;
  }
}

// ---------------------------------------------------------------------------
// Emote combos
// ---------------------------------------------------------------------------

function comboStep(count: number): string {
  if (count >= 50) return 'x50';
  if (count >= 30) return 'x30';
  if (count >= 20) return 'x20';
  if (count >= 10) return 'x10';
  if (count >= 5) return 'x5';
  return 'x2';
}

/**
 * A line from Kick or YouTube. It has no destiny.gg user: no flairs, user card,
 * whisper, mentions or mod actions. Links are formatted like destiny.gg's;
 * destiny.gg emotes are not (they mean nothing in the other chat).
 */
/** A Kick emote as Kick's own image; its name stays the text for copying and screen readers. */
function kickEmoteImage(name: string, id: string): HTMLElement {
  return h('img', {
    class: 'kick-emote',
    src: kickEmoteUrl(id),
    alt: name,
    title: name,
    loading: 'lazy',
    decoding: 'async',
    referrerPolicy: 'no-referrer',
  });
}

export class ExternalMessage extends ChatMessage {
  /** The one line for a message sent to every chat, when destiny.gg didn't get it. */
  allChats = false;
  readonly kickExpiry: number | null;
  constructor(readonly external: ExternalChatMessage) {
    super(external.text, external.timestamp, 'EXTERNAL');
    this.kickExpiry = external.source === 'kick' ? kickMessageExpiry(external.timestamp, Date.now()) : null;
    // The service's own id: the same line arriving twice is dropped (containsMessage).
    this.md5 = `${external.source}:${external.id}`;
  }

  override generateHash(): void {
    if (this.external) this.md5 = `${this.external.source}:${this.external.id}`;
    else super.generateHash();
  }

  override render(ctx: RenderContext): HTMLElement {
    const { source, user } = this.external;
    // `non-chat-user`: not a destiny.gg user, so no user card or focus on click (interactions.ts, focus.ts).
    const name = h('span', { class: 'user external-user non-chat-user' }, user.name);
    if (user.color) name.style.color = user.color;
    const text = h('span', { class: 'text' });
    // Kick emotes: the words Kick marked as emotes show Kick's image (never destiny.gg's emotes).
    const kickEmotes = new Map((this.external.emotes ?? []).map((e) => [e.name, e.id]));
    const result = formatText(this.message, {
      emotes: new Set(kickEmotes.keys()),
      mentioned: [],
      showEntireUrl: ctx.setting('showentireurl') === true,
      censorBadWords: ctx.setting('censorbadwords') === true,
      dggOrigin: ctx.config.dggOrigin,
    });
    for (const token of result.tokens) {
      const id = token.t === 'emote' ? kickEmotes.get(token.prefix) : undefined;
      text.append(...(token.t === 'emote' && id ? [kickEmoteImage(token.prefix, id)] : renderTokens([token], ctx)));
    }
    const channel = this.external.channel;
    const channelUrl = source === 'kick' && isKickChannel(channel) ? safeHref(`https://kick.com/${channel}`) : null;
    const attribution = channelUrl
      ? h(
          'a',
          { class: 'kick-channel-link', href: channelUrl, target: '_blank', rel: 'noopener noreferrer' },
          sourceIcon('kick'),
          `Kick/${channel}`,
        )
      : sourceIcon(this.allChats ? 'all' : source);
    return h(
      'div',
      { class: this.wrapClasses([`msg-source-${source}`]), dataset: { source } },
      this.buildTime(ctx),
      ' ',
      attribution,
      channelUrl ? ' ' : '',
      name,
      h('span', { class: 'ctrl' }, ': '),
      ' ',
      text,
      channelUrl
        ? h(
            'a',
            {
              class: 'kick-report-link',
              href: channelUrl,
              target: '_blank',
              rel: 'noopener noreferrer',
              title:
                'Open this channel in your browser. Select the message or the chatter in Kick chat, then choose Report.',
            },
            'Report on Kick',
          )
        : null,
      source === 'kick' && user.id !== undefined
        ? h(
            'button',
            {
              type: 'button',
              class: 'kick-mute',
              dataset: { kickMute: String(user.id) },
              'aria-label': `Mute ${user.name} in DGGr`,
              title: 'Hide this sender’s Kick messages in DGGr',
            },
            'Mute',
          )
        : null,
    );
  }
}

export class ComboMessage extends ChatMessage {
  emotecount: number;
  private combo: HTMLElement | null = null;
  private count: HTMLElement | null = null;
  complete = false;

  constructor(
    emote: string,
    timestamp: Dayjs,
    public messages: ChatMessage[],
  ) {
    super(emote, timestamp.valueOf(), 'EMOTE');
    this.emotecount = messages.length;
  }

  override render(ctx: RenderContext): HTMLElement {
    this.count = h('i', { class: 'count' }, String(this.emotecount));
    this.combo = h(
      'span',
      { class: 'chat-combo' },
      this.count,
      ' ',
      h('i', { class: 'x' }, 'X'),
      ' ',
      h('i', { class: 'hit' }, 'Hits'),
      ' ',
      h('i', { class: 'combo' }, 'C-C-C-COMBO'),
    );
    const text = h('span', { class: 'text' }, emoteElement(this.message, ctx.emotes));
    return h('div', { class: this.wrapClasses() }, this.buildTime(ctx), text, this.combo);
  }

  private refreshCount(): void {
    if (!this.el || !this.combo || !this.count) return;
    const step = comboStep(this.emotecount);
    this.el.dataset.combo = String(this.emotecount);
    this.el.dataset.comboGroup = step;
    this.combo.className = `chat-combo ${step}`;
    this.count.textContent = String(this.emotecount);
  }

  add(message: ChatMessage): void {
    this.messages.push(message);
    this.emotecount += 1;
    this.refreshCount();
    // Restart the hit animation.
    this.el?.classList.remove('combo-hit');
    void this.el?.offsetWidth;
    this.el?.classList.add('combo-hit');
  }

  containsMessage(message: ChatMessage): boolean {
    return this.messages.some((m) => m.md5 === message.md5);
  }

  completeCombo(): void {
    if (this.complete) return;
    this.refreshCount();
    this.combo?.classList.add('combo-complete');
    this.complete = true;
  }
}

// ---------------------------------------------------------------------------
// Event messages (subs, gifts, donations, broadcasts, spotlights, X posts, Vestaboard)
// ---------------------------------------------------------------------------

export interface EventData {
  uuid?: string;
  timestamp?: number;
  expirationTimestamp?: number;
  data?: string;
  user?: Record<string, unknown>;
  [key: string]: unknown;
}

const DONATION_TIERS = [0, 5, 10, 25, 50, 100];

export function donationTierClass(amountCents: number): string {
  const tier = DONATION_TIERS.findIndex((v) => amountCents < v * 100);
  return `amount-${tier !== -1 ? DONATION_TIERS[tier - 1] : '100'}`;
}

export function tierStyle(tier: number, flairs: FlairRegistry): { color: string; rainbow: boolean; flair: string } {
  const name = SubTierFlairs[tier] ?? '';
  const info = flairs.get(name);
  return { color: info?.rainbowColor ? '' : (info?.color ?? ''), rainbow: !!info?.rainbowColor, flair: name };
}

function usd(cents: number): string {
  return (Number(cents) / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export class EventMessage extends ChatMessage {
  uuid: string;
  expiration: number;

  constructor(
    type: MessageType,
    public data: EventData,
  ) {
    super(String((type === 'XPOST' ? data.text : data.data) ?? ''), data.timestamp ?? null, type);
    this.uuid = String(data.uuid ?? '');
    this.expiration = Number(data.expirationTimestamp) || 0;
    if (data.user && typeof data.user === 'object' && 'nick' in data.user) {
      this.user = new ChatUser(data.user as unknown as { nick: string });
    }
    this.generateHash();
  }

  get hasActions(): boolean {
    return !['BROADCAST', 'XPOST', 'VESTABOARD_LEAD', 'VESTABOARD_HOURLY', 'VESTABOARD_RESET'].includes(this.type);
  }

  private showsPhoto(): boolean {
    return ['SUBSCRIPTION', 'GIFTSUB', 'MASSGIFT', 'DONATION', 'SPOTLIGHT'].includes(this.type);
  }

  /** The headline ("X is now a Tier 2 subscriber"). */
  protected info(ctx: RenderContext): (Node | string)[] {
    const d = this.data;
    const u = this.user;
    const name = (user: ChatUser | null) =>
      user ? usernameElement(user, ctx, this.title) : h('a', { class: 'user' }, 'Someone');
    const tierEl = () => {
      const tier = Number(d.tier) || 1;
      const style = tierStyle(tier, ctx.flairs);
      const el = h(
        'span',
        { class: ['tier', style.rainbow && 'user', style.rainbow && style.flair] },
        String(d.tierLabel ?? `Tier ${tier}`),
      );
      if (style.color) el.style.color = style.color;
      return el;
    };
    switch (this.type) {
      case 'SUBSCRIPTION': {
        const parts: (Node | string)[] = [name(u), ' is now a ', tierEl(), ' subscriber'];
        if (d.streak)
          return [
            h('span', null, parts),
            h('span', { class: 'streak' }, `They're currently on a ${String(d.streak)} month streak`),
          ];
        return parts;
      }
      case 'GIFTSUB': {
        const giftee = new ChatUser((d.recipient ?? { nick: '' }) as { nick: string });
        return [name(u), ' gifted ', usernameElement(giftee, ctx), ' a ', tierEl(), ' subscription'];
      }
      case 'MASSGIFT': {
        const q = Number(d.quantity) || 0;
        return [name(u), ` gifted ${q} `, tierEl(), ` ${q > 1 ? 'subs' : 'sub'} to the community`];
      }
      case 'DONATION':
        return [name(u), ` donated ${usd(Number(d.amount) || 0)}`];
      case 'SPOTLIGHT':
        return [name(u), ` spotlighted by ${String(d.spotlightedBy ?? '')}`];
      case 'XPOST': {
        const handle = String(d.handle ?? '');
        return [
          h(
            'a',
            {
              class: 'user non-chat-user',
              href: `https://x.com/${encodeURIComponent(handle)}`,
              target: '_blank',
              rel: 'noopener',
            },
            `@${handle}`,
          ),
          ' posted on X',
        ];
      }
      case 'VESTABOARD_LEAD':
      case 'VESTABOARD_HOURLY':
      case 'VESTABOARD_RESET': {
        const chip = (n: unknown) => h('a', { class: 'user' }, String(n ?? ''));
        const amount = usd(Number(d.total) || 0);
        if (this.type === 'VESTABOARD_HOURLY' && !d.submitter) return ['No designs on the Vestaboard yet'];
        if (this.type === 'VESTABOARD_LEAD' && !d.isNewDesign) {
          return [chip(d.submitter), ' funded ', chip(d.artist), `'s design into the lead · ${amount}`];
        }
        const verb =
          this.type === 'VESTABOARD_LEAD'
            ? 'took the lead with a new design'
            : this.type === 'VESTABOARD_HOURLY'
              ? 'is leading the Vestaboard'
              : 'won the Vestaboard auction';
        return [chip(d.submitter), ` ${verb} · ${amount}`];
      }
      case 'BROADCAST':
      default:
        return [];
    }
  }

  protected bottom(ctx: RenderContext): HTMLElement | null {
    const d = this.data;
    if (this.type.startsWith('VESTABOARD')) {
      const bottom = h('div', { class: 'event-bottom' });
      const board = vestaboardElement(d.characters);
      if (board) bottom.append(board);
      const contributors = Array.isArray(d.contributors) ? (d.contributors as Record<string, unknown>[]) : [];
      if (contributors.length) {
        bottom.append(
          h(
            'div',
            { class: 'event-bottom-contributors' },
            h('span', { class: 'event-bottom-contributors__label' }, 'Top contributors'),
            ' ',
            h(
              'span',
              { class: 'event-bottom-contributors__list' },
              contributors.flatMap((c, i) => [
                i > 0 ? ' · ' : '',
                '@',
                h('a', { class: 'user' }, String(c.name ?? '')),
                ` ${usd(Number(c.amountCents) || 0)}`,
              ]),
            ),
          ),
        );
      }
      const prompts: Record<string, string> = {
        VESTABOARD_LEAD: 'Think you can top it? Fund a challenger or submit your own.',
        VESTABOARD_HOURLY: "The auction's live. Fund a design to take the lead.",
        VESTABOARD_RESET: 'A new auction begins now! Submit a design to claim the board.',
      };
      const open = this.type === 'VESTABOARD_HOURLY' && !d.submitter;
      bottom.append(
        h(
          'span',
          { class: 'event-bottom-text' },
          open ? 'Be the first. Submit a design to claim the board.' : (prompts[this.type] ?? ''),
        ),
        h(
          'a',
          { class: 'event-link', href: `${ctx.config.dggOrigin}/vestaboard`, target: '_blank', rel: 'noopener' },
          'Open Vestaboard',
        ),
      );
      return bottom;
    }
    if (!this.message) return null;
    const bottom = h('div', { class: 'event-bottom' }, this.buildText(ctx, true));
    if (this.type === 'DONATION' && typeof d.audio === 'string' && safeHref(d.audio)) {
      bottom.append(h('button', { class: 'tts-play', type: 'button', dataset: { audio: d.audio } }, 'Play TTS'));
    }
    if (this.type === 'XPOST' && typeof d.url === 'string' && safeHref(d.url)) {
      bottom.append(h('a', { class: 'event-link', href: d.url, target: '_blank', rel: 'noopener' }, 'Open post'));
    }
    return bottom;
  }

  override render(ctx: RenderContext): HTMLElement {
    const d = this.data;
    const extra: string[] = ['msg-event'];
    let borderColor = '';
    if (this.type === 'SUBSCRIPTION' || this.type === 'GIFTSUB' || this.type === 'MASSGIFT') {
      const style = tierStyle(Number(d.tier) || 1, ctx.flairs);
      if (style.rainbow) extra.push('rainbow-border');
      borderColor = style.color;
    }
    if (this.type === 'DONATION') extra.push(donationTierClass(Number(d.amount) || 0));
    if (this.slashme) extra.push('msg-me');

    const iconClass =
      {
        SUBSCRIPTION: 'subscription-icon regular',
        GIFTSUB: 'subscription-icon gift',
        MASSGIFT: 'subscription-icon mass-gift',
        DONATION: `donation-icon ${donationTierClass(Number(d.amount) || 0)}`,
        BROADCAST: 'broadcast-icon',
        SPOTLIGHT: 'spotlight',
        XPOST: 'xpost',
      }[this.type as string] ?? (this.type.startsWith('VESTABOARD') ? 'vestaboard' : '');

    const info = h('span', { class: 'event-info' });
    if (this.type === 'BROADCAST') {
      if (this.user && !this.user.isSystem()) {
        info.append(
          usernameElement(this.user, ctx, this.title),
          h('span', { class: 'ctrl' }, this.slashme ? '' : ': '),
          this.slashme ? ' ' : '',
        );
      }
      info.append(...this.buildText(ctx, true).childNodes);
    } else {
      info.append(...this.info(ctx));
    }

    const actions =
      this.hasActions && ctx.hasModPowers()
        ? h('button', { class: 'event-button', type: 'button', title: 'Event actions' }, icon('more'))
        : null;

    const top = h(
      'div',
      { class: 'event-top' },
      this.showsPhoto() ? profilePhoto(this.user, ctx) : null,
      info,
      h('i', { class: ['event-icon', iconClass] }),
      actions,
    );
    const wrapper = h('div', { class: 'event-wrapper' }, top);
    if (this.type !== 'BROADCAST') {
      const bottom = this.bottom(ctx);
      if (bottom) wrapper.append(bottom);
    }
    if (this.type.startsWith('VESTABOARD')) extra.push('msg-vestaboard');

    const dataset: Record<string, string | undefined> = { uuid: this.uuid || undefined };
    if (this.user && this.user.username && !this.user.isSystem()) dataset.username = this.user.username;
    if (this.type === 'GIFTSUB' && d.recipient && typeof d.recipient === 'object') {
      dataset.giftee = String((d.recipient as { nick?: string }).nick ?? '').toLowerCase();
    }
    if (this.mentioned.length) dataset.mentioned = this.mentioned.join(' ').toLowerCase();
    const el = h('div', { class: this.wrapClasses(extra), dataset }, wrapper);
    if (borderColor) el.style.borderColor = borderColor;
    return el;
  }
}

// ---------------------------------------------------------------------------
// Vestaboard
// ---------------------------------------------------------------------------

const VB_COLORS: Record<number, string> = {
  63: 'red',
  64: 'orange',
  65: 'yellow',
  66: 'green',
  67: 'blue',
  68: 'violet',
  69: 'white',
  70: 'black',
  71: 'gray',
};
const VB_CHARS: Record<number, string> = (() => {
  const map: Record<number, string> = {};
  for (let i = 0; i < 26; i += 1) map[i + 1] = String.fromCharCode(65 + i);
  const digits = '1234567890';
  for (let i = 0; i < 10; i += 1) map[27 + i] = digits[i]!;
  Object.assign(map, {
    37: '!',
    38: '@',
    39: '#',
    40: '$',
    41: '(',
    42: ')',
    44: '-',
    46: '+',
    47: '&',
    48: '=',
    49: ';',
    50: ':',
    52: "'",
    53: '"',
    54: '%',
    55: ',',
    56: '.',
    59: '/',
    60: '?',
  });
  return map;
})();

export function vestaboardElement(matrix: unknown): HTMLElement | null {
  if (!Array.isArray(matrix) || matrix.length === 0) return null;
  const grid = h('div', { class: 'vb__grid' });
  let cols = 0;
  for (const row of matrix) {
    const cells = Array.isArray(row) ? row : [];
    cols = Math.max(cols, cells.length);
    for (const code of cells) {
      const tile = h('div', { class: 'vb-tile' });
      const n = Number(code);
      if (VB_COLORS[n]) tile.classList.add(`vb-tile--${VB_COLORS[n]}`);
      else if (VB_CHARS[n]) tile.append(h('span', { class: 'vb-tile__ch' }, VB_CHARS[n]!));
      grid.append(tile);
    }
  }
  grid.style.gridTemplateColumns = `repeat(${cols || 22}, 1fr)`;
  return h('div', { class: 'vb' }, grid);
}
