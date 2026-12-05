type StartupEvent = 'ready-to-show' | 'show' | 'close' | 'closed';

interface StartupWindow {
  once(event: StartupEvent, listener: () => void): void;
  removeListener(event: StartupEvent, listener: () => void): void;
  isDestroyed(): boolean;
  isVisible(): boolean;
  show(): void;
}

/** Allow one initial show, with a fallback if the renderer is slow. */
export function showWindowWhenReady(win: StartupWindow, showWindow = () => win.show()): void {
  if (win.isDestroyed() || win.isVisible()) return;
  const cancel = () => {
    clearTimeout(timer);
    win.removeListener('ready-to-show', show);
    win.removeListener('show', cancel);
    win.removeListener('close', cancel);
    win.removeListener('closed', cancel);
  };
  const show = () => {
    cancel();
    if (!win.isDestroyed() && !win.isVisible()) showWindow();
  };
  const timer = setTimeout(show, 5000);
  win.once('ready-to-show', show);
  // A window that has already shown or been closed to the tray should stay where the user left it.
  win.once('show', cancel);
  win.once('close', cancel);
  win.once('closed', cancel);
}
