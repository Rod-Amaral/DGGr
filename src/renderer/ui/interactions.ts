import type { Chat } from '../chat';
import { autoFocus } from './dom';
import { closeMenus } from './menus/menu';

/** Wires clicks, right-clicks and keys on the chat output and chrome. */
export function bindInteractions(chat: Chat): void {
  const { layout } = chat;
  const output = layout.outputFrame;
  let audio: HTMLAudioElement | null = null;
  let audioButton: HTMLElement | null = null;

  output.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;

    const eventButton = target.closest<HTMLElement>('.event-button');
    if (eventButton) {
      const uuid = eventButton.closest<HTMLElement>('[data-uuid]')?.dataset.uuid ?? '';
      chat.menus.get('event-actions')?.openFor(uuid, eventButton);
      return;
    }
    const tts = target.closest<HTMLElement>('.tts-play');
    if (tts) {
      e.preventDefault();
      const url = tts.dataset.audio;
      if (!url) return;
      if (audio && audioButton === tts) {
        if (audio.paused) void audio.play().catch(() => {});
        else audio.pause();
        return;
      }
      audio?.pause();
      const a = new Audio(url);
      audio = a;
      audioButton = tts;
      const stopped = () => {
        tts.classList.remove('playing');
        tts.textContent = 'Play TTS';
      };
      a.addEventListener('play', () => {
        tts.classList.add('playing');
        tts.textContent = 'Pause TTS';
      });
      a.addEventListener('pause', stopped);
      a.addEventListener('ended', stopped);
      a.addEventListener('error', stopped);
      void a.play().catch(stopped);
      return;
    }
    if (target.closest('a[href]')) return;

    const censored = target.closest<HTMLElement>('.censored');
    if (censored) {
      const nick = censored.dataset.username;
      chat
        .getActiveWindow()
        .lines.querySelectorAll(`.censored[data-username="${CSS.escape(nick ?? '')}"]`)
        .forEach((l) => l.classList.remove('censored'));
      return;
    }
    const whisperUser = target.closest('.msg-whisper .user');
    if (whisperUser) {
      const msg = whisperUser.closest<HTMLElement>('.msg-chat');
      if (msg?.dataset.username) chat.openConversation(whisperUser.textContent ?? msg.dataset.username);
      return;
    }
    if (window.getSelection()?.isCollapsed !== false) {
      chat.focus.toggleElement(target);
      closeMenus(chat);
      if (!target.closest('.user, .chat-user, .flair')) autoFocus(chat.input.el);
    }
  });

  // Android WebView can select a word before delivering the long-press contextmenu.
  // Keep the native copy menu if the reader had already selected text before touching the line.
  let selectionAtTouchStart: boolean | undefined;
  output.addEventListener('pointerdown', (event) => {
    selectionAtTouchStart = event.pointerType === 'touch' ? window.getSelection()?.isCollapsed === false : undefined;
  });
  output.addEventListener('contextmenu', (e) => {
    const target = e.target as Element;
    const selection = window.getSelection();
    const beforeTouch = selectionAtTouchStart;
    selectionAtTouchStart = undefined;
    const handled = () => {
      e.preventDefault();
      if (beforeTouch === false && !selection?.isCollapsed) selection?.removeAllRanges();
    };
    const emote = target.closest<HTMLElement>('.text .emote, .event-bottom .emote, .event-info .emote');
    if (emote?.dataset.emote) {
      handled();
      chat.menus.get('message-actions')?.hide();
      chat.menus.get('emote-tooltip')?.open(emote.dataset.emote, e.clientX, e.clientY);
      return;
    }
    // Leave link, image and selected-text actions to the browser or native host.
    if (target.closest('a[href], img, button') || (beforeTouch ?? selection?.isCollapsed === false)) return;
    const row = target.closest<HTMLElement>('.msg-chat');
    const user = target.closest<HTMLElement>('.user, .chat-user');
    if (user && !user.classList.contains('tier') && !user.classList.contains('non-chat-user')) {
      handled();
      chat.menus.get('message-actions')?.hide();
      chat.menus
        .get('user-info')
        ?.open(user.textContent ?? '', user.matches('.user') ? row : null, e.clientX, e.clientY);
      return;
    }
    if (row && chat.menus.get('message-actions')?.openFor(row, e.clientX, e.clientY)) handled();
  });

  output.addEventListener('keydown', (e) => {
    selectionAtTouchStart = undefined;
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
    const row = e.target as HTMLElement;
    if (!row.matches('.msg-chat[tabindex="0"]')) return;
    const bounds = row.getBoundingClientRect();
    if (chat.menus.get('message-actions')?.openFor(row, bounds.left + 8, bounds.bottom)) e.preventDefault();
  });

  // Emote picker items can be right-clicked too.
  layout.menus.addEventListener('contextmenu', (e) => {
    const emote = (e.target as HTMLElement).closest<HTMLElement>('.emote-item .emote');
    if (emote?.dataset.emote) {
      e.preventDefault();
      chat.menus.get('emote-tooltip')?.open(emote.dataset.emote, e.clientX, e.clientY);
    }
  });

  layout.tabs.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const close = target.closest<HTMLElement>('[data-close]');
    if (close) {
      closeMenus(chat);
      chat.removeWindow(close.dataset.close!);
      autoFocus(chat.input.el);
      return;
    }
    const tab = target.closest<HTMLElement>('[data-name]');
    if (tab) {
      closeMenus(chat);
      chat.windowToFront(tab.dataset.name!);
      chat.menus.get('whispers')?.redraw();
      autoFocus(chat.input.el);
    }
  });

  layout.loginScreen.addEventListener('click', (e) => {
    const action = (e.target as HTMLElement).closest<HTMLElement>('[data-action]')?.dataset.action;
    if (!action && e.target !== layout.loginScreen) return;
    layout.hideLogin();
    if (action === 'login') chat.bridge.auth.login();
    else if (action === 'cookie') chat.bridge.auth.cookieLogin();
    else if (action === 'key') chat.bridge.auth.loginWithKey();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!layout.loginScreen.hidden) {
      layout.hideLogin();
    } else if (chat.menus.anyVisible()) {
      if (chat.menus.get('about')?.backToOverview()) return;
      closeMenus(chat, { all: true });
    } else if (chat.eventBar.isSelected()) {
      chat.eventBar.unselect();
    } else if (!chat.getActiveWindow().pinned) {
      chat.getActiveWindow().scrollBottom();
    } else if (chat.focus.isFocused()) {
      chat.focus.clearFocus();
    }
  });

  // Typing anywhere sends keys to the input.
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || chat.menus.get('about')?.visible) return;
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLSelectElement ||
      (active instanceof HTMLElement && !!active.closest('button, a[href], .chat-menu'))
    )
      return;
    chat.input.focus();
  });

  window.addEventListener('focus', () => {
    if (window.getSelection()?.isCollapsed !== false && !chat.menus.anyVisible()) autoFocus(chat.input.el);
  });
}
