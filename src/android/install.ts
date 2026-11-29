import { createAndroidBridge } from './bridge';

document.documentElement.classList.add('platform-android');
window.dggDesktop = createAndroidBridge();
