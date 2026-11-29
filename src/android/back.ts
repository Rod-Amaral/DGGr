// Android back button/gesture (asked by MainActivity through window.__dggBack):
// close the innermost thing that is open, and only leave the app when nothing is.

import { closeMenus } from '../renderer/ui/menus/menu';
import { closeLoginDialog } from './login-dialog';

declare global {
  interface Window {
    __dggBack?: () => boolean;
  }
}

export function installBackHandler(): void {
  window.__dggBack = () => {
    const chat = window.__dggChat;
    if (closeLoginDialog()) return true;
    if (!chat) return false;
    if (chat.updates.dialogOpen) {
      chat.updates.closeDialog();
      return true;
    }
    if (!chat.layout.loginScreen.hidden) {
      chat.layout.hideLogin();
      return true;
    }
    if (chat.menus.all().some((m) => m.visible)) {
      closeMenus(chat, { all: true });
      return true;
    }
    if (chat.getActiveWindow() !== chat.mainWindow) {
      chat.windowToFront('main');
      return true;
    }
    return false;
  };
}
