import type { Chat } from '../../chat';
import { h, icon } from '../dom';
import { emoteElement } from '../messages';
import { Menu } from './base';

/** Right-click an emote: big preview, who made it, tier, and favorite toggle. */
export class EmoteTooltip extends Menu {
  private prefix = '';
  private image = h('div', { class: 'emote-image' });
  private nameEl = h('span', { class: 'emote-name' });
  private creator = h('span', { class: 'emote-creator' });
  private tier = h('span', { class: 'emote-tier' });
  private favorite = h('button', { class: 'emote-favorite', type: 'button' }, icon('star'));

  constructor(chat: Chat) {
    super(chat, 'emote-tooltip', '', { floating: true, className: 'emote-tooltip' });
    this.body.append(
      this.image,
      h('div', { class: 'emote-meta' }, this.nameEl, this.creator, this.tier),
      this.favorite,
    );
    this.favorite.addEventListener('click', () => {
      const on = this.chat.toggleFavoriteEmote(this.prefix);
      this.setFavorite(on);
    });
  }

  open(prefix: string, x: number, y: number): void {
    const emote = this.chat.emotes.get(prefix);
    this.prefix = prefix;
    this.image.replaceChildren(emoteElement(prefix, this.chat.emotes));
    this.nameEl.textContent = prefix;
    this.creator.textContent = emote?.creator ? `by ${emote.creator}` : '';
    this.creator.hidden = !emote?.creator;
    const label = emote?.patreonOnly
      ? 'Patreon'
      : emote && emote.minimumSubTier > 0
        ? `Tier ${emote.minimumSubTier}`
        : '';
    this.tier.textContent = label;
    this.tier.hidden = !label;
    this.setFavorite(this.chat.favoriteEmotes.has(prefix));
    this.show();
    this.positionAt(x, y);
  }

  private setFavorite(on: boolean): void {
    this.favorite.classList.toggle('favorited', on);
    this.favorite.title = on ? 'Unfavorite emote' : 'Favorite emote';
  }
}
