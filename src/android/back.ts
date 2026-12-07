// Android back button/gesture (asked by MainActivity through window.__dggBack):
// close the innermost thing that is open, and only leave the app when nothing is.

import { closeLoginDialog } from './login-dialog';

declare global {
  interface Window {
    __dggBack?: () => boolean;
  }
}

export function installBackHandler(): void {
  window.__dggBack = () => {
    const chat = window.__dggChat;
    const xPostNotice = document.querySelector<HTMLDialogElement>('dialog.x-post-consent[open]');
    if (xPostNotice) {
      xPostNotice.close();
      return true;
    }
    if (closeLoginDialog()) return true;
    if (!chat) return false;
    if (chat.policies.closeNotice()) return true;
    if (chat.updates.dialogOpen) {
      chat.updates.closeDialog();
      return true;
    }
    if (!chat.layout.loginScreen.hidden) {
      chat.layout.hideLogin();
      return true;
    }
    const menus = chat.menus.all();
    // Close the floating preview or card before dismissing the sheet it opened from.
    const menu = menus.findLast((m) => m.visible && m.options.floating) ?? menus.findLast((m) => m.visible);
    if (menu) {
      const about = chat.menus.get('about');
      if (menu === about && about.backToOverview()) return true;
      menu.hide();
      return true;
    }
    if (chat.getActiveWindow() !== chat.mainWindow) {
      chat.windowToFront(chat.mainWindow.name);
      return true;
    }
    return false;
  };
}
