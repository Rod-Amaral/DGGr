import type { DesktopBridge } from '../shared/ipc';
import { Chat } from './chat';
import { bindInteractions } from './ui/interactions';
import { LinkPreview } from './ui/link-preview';

declare global {
  interface Window {
    dggDesktop: DesktopBridge;
    __dggChat?: Chat;
  }
}

function boot(): void {
  const root = document.getElementById('app');
  if (!root || !window.dggDesktop) {
    document.body.textContent = 'DGG Chat failed to start.';
    return;
  }
  const chat = new Chat(window.dggDesktop, root);
  bindInteractions(chat);
  new LinkPreview(chat);
  window.__dggChat = chat;
  void chat.start();
  chat.input.focus();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
