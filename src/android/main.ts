// Android entry point: restores durable storage, installs the native bridge,
// marks the page as the Android layout, then starts the regular chat client
// (src/renderer/main.ts). Order matters: settings must be restored before the
// bridge and the chat read them, and the bridge must exist before the chat boots.

import { installBackHandler } from './back';
import { createAndroidBridge, restoreDraft, syncChat } from './bridge';
import { mirrorStorageWrites, restoreDurableStorage } from './storage';

void (async () => {
  document.documentElement.classList.add('platform-android');
  await restoreDurableStorage();
  mirrorStorageWrites();
  window.dggDesktop = createAndroidBridge();
  await import('../renderer/main');
  syncChat();
  void restoreDraft();
  installBackHandler();
})();
