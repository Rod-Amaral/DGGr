// Contract between the main process (network, auth, OS integration) and the
// renderer (the chat client). Everything the renderer can ask of the main
// process goes through `DesktopBridge`, exposed by the preload as
// `window.dggDesktop`.

export const IPC = {
  wsConnect: 'dgg:ws-connect',
  wsDisconnect: 'dgg:ws-disconnect',
  wsSend: 'dgg:ws-send',
  wsEvent: 'dgg:ws-event',
  http: 'dgg:http',
  clientConfig: 'dgg:client-config',
  login: 'dgg:login',
  logout: 'dgg:logout',
  cookieLogin: 'dgg:cookie-login-open',
  loginBrowser: 'dgg:login-browser',
  cookieOpenBrowser: 'dgg:cookie-open-browser',
  authChanged: 'dgg:auth-changed',
  openExternal: 'dgg:open-external',
  openDggPage: 'dgg:open-dgg-page',
  attention: 'dgg:attention',
  focusWindow: 'dgg:focus-window',
  setUnread: 'dgg:set-unread',
  appInfo: 'dgg:app-info',
  menuCommand: 'dgg:menu-command',
  cookieSubmit: 'dgg:cookie-login',
  cookieCancel: 'dgg:cookie-cancel',
} as const;

/** Events the main process forwards from the chat websocket. */
export type WsEvent =
  | { type: 'connecting'; url: string }
  | { type: 'open' }
  | { type: 'message'; data: string }
  | { type: 'close'; code: number; reason: string }
  | { type: 'error'; message: string };

export interface HttpRequest {
  url: string;
  method?: 'GET' | 'POST' | 'DELETE' | 'PUT';
  headers?: Record<string, string>;
  body?: string;
  /** Send the destiny.gg session cookies (only honoured for destiny.gg hosts). */
  credentials?: boolean;
}

export interface HttpResponse {
  ok: boolean;
  status: number;
  body: string;
  contentType: string;
}

/** Values the official chat page is configured with (scraped at runtime). */
export interface ClientConfig {
  wsUrl: string;
  cdn: string;
  cacheKey: string;
  dggOrigin: string;
  banAppealUrl: string | null;
  profilePhotos: Record<string, string>;
  amazonTags: Record<string, string> | null;
}

export interface AppInfo {
  version: string;
  platform: string;
  electron: string;
  chrome: string;
}

/** Commands the app menu sends to the renderer. */
export type MenuCommand = 'reload-chat' | 'reconnect' | 'focus-input' | 'open-settings' | 'toggle-compact';

export interface DesktopBridge {
  ws: {
    connect(url: string): void;
    disconnect(): void;
    send(frame: string): void;
    onEvent(listener: (event: WsEvent) => void): () => void;
  };
  http(request: HttpRequest): Promise<HttpResponse>;
  clientConfig(): Promise<ClientConfig>;
  auth: {
    login(): void;
    logout(): void;
    cookieLogin(): void;
    /** Sign in in the default browser, then paste the session cookies. */
    loginWithBrowser(): void;
    onChanged(listener: () => void): () => void;
  };
  openExternal(url: string): void;
  openDggPage(url: string): void;
  attention(): void;
  focusWindow(): void;
  setUnread(count: number): void;
  appInfo(): Promise<AppInfo>;
  onMenuCommand(listener: (command: MenuCommand) => void): () => void;
}
