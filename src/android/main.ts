// Android entry point: installs the native bridge, marks the page as the
// Android layout, then starts the regular chat client (src/renderer/main.ts).
// Import order matters: the bridge must exist before the chat boots.

import './install';
import '../renderer/main';
import { installBackHandler } from './back';

installBackHandler();
