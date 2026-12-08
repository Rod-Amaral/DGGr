# Architecture

DGGr runs its own TypeScript chat client in an Electron window on desktop and a Capacitor WebView on Android. Each platform supplies the socket, HTTP transport and login session through the same bridge.

[Runtime architecture](#runtime-architecture) · [Where state lives](#where-state-lives) · [Path of a chat line](#data-flow-of-a-chat-line) · [Desktop chat integrations](#other-chats-power-users-desktop)

## Runtime architecture

![DGGr architecture tracing a chat message through the shared renderer and either native host to destiny.gg, with desktop branches for Kick and opt-in YouTube Live.](images/architecture.svg)

Before connecting, DGGr reads the socket URL, CDN and asset cache key from `/embed/chat`. The default socket is `wss://chat.destiny.gg/ws`. The chat page itself ships with DGGr. Emote and flair **metadata** travels through native HTTP. The browser loads the corresponding **stylesheets and images** under its resource policy. [Client configuration](../src/main/client-config.ts) · [Renderer startup](../src/renderer/chat.ts) · [Content Security Policy](../src/renderer/index.html)

The shared contract defines the calls and events a chat window can use. The Electron preload forwards them through IPC. The Android adapter maps them to Capacitor plugin methods and listeners. [Bridge contract](../src/shared/ipc.ts) · [Electron preload](../src/preload/preload.ts) · [Android adapter](../src/android/bridge.ts)

### Where state lives

| State                            | Desktop                                                                                                                           | Android                                                                                                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Live connection and scrollback   | Each chat window owns a renderer and a native socket. Up to eight windows share the login.                                        | The WebView owns chat state. The native plugin owns the socket. An optional foreground service keeps chat connected in the background.                 |
| Chat settings                    | The main window writes `chat.settings` to localStorage. Extra windows start with those values and keep their overrides in memory. | WebView localStorage is mirrored to native SharedPreferences and restored before chat starts.                                                          |
| App preferences and custom skins | `window-settings.json` holds app preferences and the selected skin ID. User-created skins live in the app’s `skins/` directory.   | Mirrored app preferences hold the selected skin ID. User-created skins live in private `files/skins/`.                                                 |
| destiny.gg login                 | The native `persist:dgg` session is shared across chat windows.                                                                   | The native cookie jar keeps session cookies in memory and saves expiring cookies in private storage. Website sign-in uses an isolated WebView profile. |

With a website session, `SettingsSync` sends official chat settings through `Api` to `/api/chat/me/settings`. App preferences and skin files stay on the device. Both platforms validate and migrate skin data before generating styles and registering custom emotes. [Settings sync](../src/renderer/core/settings-sync.ts) · [Android storage mirror](../src/android/storage.ts) · [Skin format](SKINS.md)

## Process boundaries and security

- **Renderer:** `app://chat/index.html` on the desktop default session, with `sandbox: true`, `contextIsolation: true` and no `nodeIntegration`. Its CSP has `connect-src 'none'`. JavaScript HTTP and WebSocket traffic goes through `window.dggDesktop`. Stylesheet, image, font and media elements follow their own CSP directives.
- **Main process:** every IPC handler checks that the sender is a chat window showing the chat UI (`fromChatUi` / `senderChatWindow`). The HTTP proxy only allows the hosts in `ALLOWED_HOSTS` and only attaches dgg cookies for `*.destiny.gg`.
- **Sessions:** the destiny.gg session lives in the `persist:dgg` partition. Login windows and dgg page windows use it; the chat UI never touches cookies.
- **Navigation:** the chat window never navigates, and links open in the system browser. Login windows may visit OAuth providers only while a login flow is active (`loginFlow`).
- **Upload window** (`src/main/upload-window.ts`): on desktop and Android, choosing Imgur opens its upload page in the system browser. The user copies the link into chat. On desktop, kappalol.com and Litterbox open in a sandboxed app window with **its own session** (`persist:uploads`, no destiny.gg cookies, no preload). It may navigate to any https page, and its pop-ups (e.g. a host's sign-in) stay in that session. The main process attaches the DevTools protocol to that window only to read the host's **upload response** (`Network.getResponseBody` for requests `isUploadRequest()` matches). `src/main/upload-links.ts` accepts only links in that host's format. Litterbox upload POSTs on desktop and Android use the `DGGr` User-Agent. When all uploads finish, the desktop window sends the links to the chat UI (`uploadLinks`), which inserts them at the caret, and the window closes. **Pasting to upload** (`AppPrefs.pasteUpload`, off by default): with kappalol.com or Litterbox selected on desktop, a paste into the message box with images or videos (`Chat.pasteUpload`, `isPasteUploadType`; at most 10 files and 200 MB) sends their bytes over `uploadPaste`; `src/main/paste-upload.ts` checks them again, writes them with safe names to `<userData>/pasted-uploads/<random>/`, and the upload window hands them to the host page's own file input (`DOM.setFileInputFiles`, only while the page is on the host's own site), so the site uploads them as if picked there and the usual link capture takes over. Files dropped anywhere on a chat window take the same path (`ui/drop-upload.ts` → `Chat.uploadDropped`): a highlight shows while files are dragged over the window, saying where they'll go (or how to turn the setting on), and only images and videos are taken; Android has no drag and drop. A pasted upload runs in a hidden window (`quiet`): it only shows if no upload request starts within 15 s, the file input never appears on the host's own page, network capture is unavailable, or an upload brings back no link, so the user sees what the site needs (a consent box, a sign-in, an error). Each paste or drop uses its own upload window so batches can finish independently. The link goes only to the chat window that started the upload, without bringing that chat to the front. Closing a chat also closes its upload windows. The copies are deleted when their upload window closes, and the folder is emptied at startup in case DGGr crashed mid-upload. On Android there's no upload window: the bridge sends each pasted file as base64 to `DggNativePlugin.uploadBytes` (kappalol.com and Litterbox only, at most 25 MB a file, checked again in Java), which posts it to the host's upload API the same way `uploadFile` posts a picked file.

- **Untrusted text:** user text is always turned into DOM with `textContent`/`createTextNode`, via `ui/dom.ts › h()`. Message formatting produces tokens (`core/text/tokenize.ts`) that are rendered as nodes, never as HTML strings.

If some files in an upload succeed and others fail, DGGr inserts the successful links into the original draft and keeps the host window open so the user can retry.

Reopening the same Litterbox window applies a newly saved expiry preference. Opening it again with the same preference keeps any expiry selected on the page.

### X post previews

The chat renderer recognizes X post links locally. Choosing **Load X post** in the per-post notice opens a separate preview for the numeric ID. Desktop and Android both load the same bundled `x-embed.html` and `x-embed.js` in a view with no chat IPC or native bridge. X’s widget renders the post. The preview offers the original post on X if the widget cannot display it.

## Background mode and notifications

`src/main/background.ts` owns the tray, native notifications and start-at-login:

- **Close to tray:** closing the **main** chat window is turned into `hide()` unless the user is quitting (`quitting`, set by `before-quit`, the tray/File "Quit" item, Windows `session-end` and `powerMonitor` `shutdown`). The renderer keeps running (`backgroundThrottling: false`), so the chat stays connected. The startup fallback is cancelled on the first show or close.
- **Notifications:** the renderer decides _what_ is notification-worthy. That's a highlighted line (mention, highlighted nick, custom highlight) or a whisper, while the app is away (`document.hidden || !document.hasFocus()`). It calls `dggDesktop.notify()`. The main process applies the user's prefs, shows an Electron `Notification`, keeps a reference until it's clicked or closed, and counts unseen ones for the tray dot. A click shows the window and sends `notificationClick` back, so the renderer can open the whisper conversation.
- **App prefs** (`closeToTray`, `startAtLogin`, `notifyMentions`, `notifyWhispers`, `uploadHost`, `pasteUpload`) live in the main process's `window-settings.json`, not in chat settings, so they're never uploaded to destiny.gg. Startup validates each saved field and uses its default when the value is invalid.
- **Start at login:** `app.setLoginItemSettings` on Windows/macOS (with `--hidden`; macOS uses `wasOpenedAtLogin`), and an XDG autostart `.desktop` file on Linux. Packaged builds only. With a tray available, chat windows start hidden and restore their saved maximized state when first shown.
- **Windows:** toasts need a Start-menu shortcut carrying the AppUserModelID. The installer makes one; `ensureWindowsShortcut` creates it for portable/unpacked builds.

## Several chat windows (desktop)

The user can open up to eight chat windows (`MAX_CHAT_WINDOWS`, `src/main/window-set.ts`), each a full copy of the renderer. One slot is reserved for the main window, even while it is closed. `main.ts` keeps a `ChatWindow` record per window: its `BrowserWindow`, **its own `DggSocket`**, whether it's the **main** window, its saved place and its unread count.

- **Opening:** File › New Window (Ctrl+Shift+N), the tray's "New Window", the Windows jump-list task / macOS Dock menu (`--new-window`), and a second launch. The single-instance lock stays: a second launch goes to `onSecondInstance`, which brings back the main window (reopening it if it was closed) or a window in the tray, or else opens a new window. `--hidden` (start at login) opens nothing. A new window opens 32 px below and right of the active one.
- **Main and extra windows:** the first window is the main one. Windows opened later are extra windows, loaded as `app://chat/index.html?window=extra` (`Chat.isExtraWindow`). An extra window starts with the main window's chat settings and skin, and keeps its own changes **in memory only**. It doesn't write `chat.settings` or the skin's start-up CSS cache, doesn't upload settings or read them from the profile, and doesn't set `AppPrefs.skin`. It ignores the main window's skin changes. Settings › shows a note saying so.
- **Separate in each window:** the chat connection, tabs and whisper conversations, scrollback and scroll position, input draft, open menus, position and size, and (in extra windows) chat settings and the skin in use.
- **Shared:** the destiny.gg login (cookies in `persist:dgg`), app prefs (notifications, upload site, emotes as text, …), the user's skin files, and zoom, always-on-top and the menu-bar setting. `prefsChanged` and `authChanged` go to every window. After a skin file is saved or removed, the other windows get `skinsChanged` and reread the files (`SkinManager.syncFromDisk`), so a skin made in any window can be picked in all of them.
- **IPC:** handlers find the sending window with `senderChatWindow(event)` (any chat window on `app://chat`). Socket frames, uploads, attention, dialogs and `appInfo.visible` belong to the sending window. Menu commands go to the window in front (`activeChatWindow`).
- **Notifications:** every window sees the same mentions and whispers, so the main process shows the same notification only once in five seconds (`NotificationDeduper`). A click goes to the window that asked. The tray dot shows the highest unread-whisper count of any window.
- **Closing and quitting:** closing an extra window closes it for good, with its settings and skin. Closing the main window hides it to the tray as before (without a tray it closes, and comes back with the next start or "Open DGGr"). Quit closes all of them.
- **Restored on restart (rule 12):** the main window's place is `bounds`/`maximized`, the extra windows' places are `extraWindows` in `window-settings.json`. Extra windows come back with the main window's saved settings and skin. Opening or closing a window saves at once, as do changes to zoom, always-on-top and menu-bar visibility. Moves and resizes are saved after 500 ms and on close and quit. Quitting saves the set before the windows close (`freezeWindowSet`).

## Data flow of a chat line

`DggSource` owns frame parsing and reconnect timing on both platforms. The native socket supplies the lifecycle events and raw frames.

1. The native socket receives a `MSG` frame and delivers it through the bridge. `DggSource` parses the frame and emits `DISPATCH` to update the user cache before the `MSG` handler runs.
2. `Chat` applies mentions, highlights and other line state. `ChatWindow` renders the formatted message into the timeline.
3. When a signed-in user submits an ordinary public message, `Chat` shows a pending line and sends the encoded frame through the native socket. The matching server echo updates that line with its server timestamp.

Whisper tabs send `PRIVMSG`. A standalone emote waits for the server echo so the chat can combine consecutive matching emotes. The message renderer turns tokens into text nodes and elements, and checks link destinations with `safeHref`. [Frame dispatch](../src/renderer/core/source.ts) · [Send and receive handlers](../src/renderer/chat.ts) · [Message rendering](../src/renderer/ui/messages.ts) · [Emote and flair DOM contract](PROTOCOL.md#the-emoteflair-stylesheet-contract)

## Other chats (power users, desktop)

Desktop releases offer Kick chat in **Settings › Power user**. YouTube live chat is compiled only when a desktop source build explicitly passes `--enable-youtube-chat` to `scripts/build.mjs`. The desktop builder substitutes `__DGGR_YOUTUBE_CHAT__` at compile time. The Android builder always substitutes `false`. The public video-link preview uses oEmbed independently of live chat. Both chat integrations use their official APIs with keys the user provides. DGGr ships no keys. Undocumented endpoints (Kick's Pusher socket, `kick.com/api/v2`, YouTube's page data) are not used: Kick's terms §1.4 and YouTube's terms forbid that kind of access, and AGENTS.md rule 8 rules out getting around their bot checks.

- **Preferences:** `shared/external-chats.ts` (`ExternalChatPrefs`: `powerUser`, and per service `show`, `send`, `mode`, channel or stream). App-only, kept in `window-settings.json` (`WindowSettings.externalChats`), checked field by field on load.
- **Keys:** `src/main/key-store.ts` keeps them in `<userData>/external-keys.json`, each encrypted with `safeStorage`. Nothing is stored when encryption isn't available. The chat window can set or remove keys (`externalChats.setKey` / `removeKeys`) but never reads them; `AppPrefs.externalKeysSaved` only names the saved fields.
- **Messages:** the main process sends each line as `ExternalChatMessage` on `IPC.externalMessage`. The chat window checks it again (`normalizeExternalMessage`), drops it unless that chat is shown, and renders an `ExternalMessage`: no destiny.gg user, so no flairs, user card, focus, mentions or emotes; links are formatted like destiny.gg's, without affiliate tags. The service's id is the line's key, so a repeat is dropped.
- **Source icon:** every destiny.gg and external line carries a `.source-icon`; it's visible only while `#app.chat-multi-source` is set (more than one chat shown). destiny.gg's icon is its favicon, loaded by the stylesheet at runtime; Kick's is an original "K" mark (its terms don't allow the logo); YouTube's is the YouTube icon. Every Kick post has a visible link to its broadcaster’s channel, including posts sent to “All”. The source comes from the signed webhook or the channel resolved for the outgoing request. The text link remains visible when source icons are hidden.
- **Menu:** View › Chat Sources (power users only) turns each chat on or off.
- **Local Kick mutes:** the signed `chat.message.sent` webhook identifies the sender by `sender.user_id`. DGGr offers a Mute action for an identified sender and stores the ID with its display name in the desktop preferences. The main process drops matching signed messages before broadcasting them. Every chat window also removes matching entries on preference changes. Mutes cover all Kick channels and survive restarting or turning the display off. Settings lists muted senders for unmuting, including while Power user is off. Signing out of Kick, removing its keys, or confirming that Kick has revoked or reduced authorization clears the list. This works locally without contacting Kick or syncing to destiny.gg.
- **Kick history:** displayed incoming and outgoing Kick entries, including their message IDs, stay in renderer memory for up to 24 hours. Every open window removes expired entries on its own timer and on system resume. Turning off Kick chat or Power user, signing out of Kick or removing its keys clears the displayed history. New public messages may arrive after sign-out if a channel is still enabled. Input history separately retains the user’s own typed text and commands. The feed interleaves distinct per-service entries. Section 6 restricts commingling and requires source attribution. Kick has not confirmed whether this mixed-feed layout is permitted; seek written clarification before treating that question as resolved. [Kick Developer Agreement](https://dev.kick.com/terms-of-service).
- **YouTube reading** (`src/main/youtube-chat.ts`): `videos.list` finds the stream's `activeLiveChatId` (1 quota unit), then `liveChatMessages.list` is polled (5 units) with `nextPageToken`, waiting the longer of YouTube's `pollingIntervalMillis` and the user's interval (`youtube.pollSeconds`: 5–30 s; at 10 s a 10,000-unit day lasts about 5.5 hours). Only the last 20 lines of the first page's backlog are shown. Not live: checks again every minute. Rejected key or API off: stops and says so. Quota used up: retries every 30 minutes. `streamList` isn't used: its plain-HTTP framing isn't documented, only gRPC.
- **Requests** go through `externalApiGet` in `main.ts`: only hosts marked `'main'` in `ALLOWED_HOSTS` (never reachable from the renderer proxy), a cookie-less in-memory session (`external-chats`), and the key in the `X-Goog-Api-Key` header, never in a URL.
- **Status:** each reader reports an `ExternalStatus` (`off`, `connecting`, `live`, `waiting`, `error`) on `IPC.externalStatus`. Settings shows it under each chat, and the chat window adds an info line (an error line for `error`). `reconcileExternalChats()` starts or stops readers when the prefs or keys change and at startup.
- **Kick reading** (`src/main/kick-chat.ts`, `kick-webhook-server.ts`): Kick's public API only delivers chat as webhooks to a public HTTPS address. DGGr listens on `127.0.0.1:47822` (`KICK_WEBHOOK_ADDRESS`); the user runs a tunnel (ngrok, Cloudflare Tunnel) to it and sets the tunnel's address as their Kick app's webhook URL. DGGr gets an app token (client credentials, `id.kick.com`), looks up the channel's `broadcaster_user_id`, and subscribes the app to `chat.message.sent` for it (reusing an existing subscription; one it created is removed when Kick chat is turned off or the channel changes). A delivery is accepted only if Kick's RSA signature over `<message id>.<timestamp>.<body>` checks out against `api.kick.com/public/v1/public-key`, it's for the subscribed channel, and it's under 10 minutes old; anything else is refused (401) or acknowledged and dropped. `[emote:id:Name]` codes become their name as a word of the line, and the message carries `emotes: [{ name, id }]` (`kickEmotes`); the renderer shows those words as Kick's image, `https://files.kick.com/emotes/<id>/fullsize` (`kickEmoteUrl`, ids digits only, checked again in `normalizeExternalMessage`). Kick's API lists no channel's emotes, so there's no Kick emote picker or autocomplete; sent lines show emote codes as typed. **Start ngrok with DGGr** (`src/main/ngrok.ts`, `KickChatPrefs.startNgrok`/`ngrokPath`): while Kick chat is on, DGGr runs the user's own ngrok, `ngrok http 127.0.0.1:47822 --log stdout --log-format json`, without a shell, and only a file called `ngrok`/`ngrok.exe` (`isNgrokPath`; found on PATH unless the user gave a path). The public address comes from ngrok's JSON log ("started tunnel"); `ERR_NGROK_*` codes become plain explanations. It's stopped when Kick chat is turned off, on quit, on Windows session end and on process exit. A killed or crashed DGGr skips all of those, so the ngrok's process id is saved in `<userData>/ngrok-process.json` while it runs; at the next start (`stopLeftoverNgrok`) that process is stopped only if it's still running with exactly DGGr's command line (`isDggrNgrok`: an ngrok file with `NGROK_ARGS`), read with `Get-CimInstance Win32_Process` on Windows or `ps` elsewhere. An ngrok the user runs themselves never has those arguments, so it's left alone. DGGr never reads the authtoken and talks to no ngrok host itself. Refused keys or an unknown channel stop it with a message; network trouble retries with growing waits; after 3 quiet minutes the status says what to check.
- **Sign-in** (`src/main/external-auth.ts`): OAuth 2 code flow with PKCE and the user's own app, in the system browser (rule 8). Kick redirects to `http://localhost:47821/callback` (`KICK_REDIRECT_URI`, which the user registers in their Kick app); Google to `http://127.0.0.1:<any free port>/callback` (allowed for "Desktop app" clients). DGGr listens on 127.0.0.1 and ::1 only while a sign-in is open (5 minutes at most), checks `state`, exchanges the code (`id.kick.com` / `oauth2.googleapis.com`) and reads the account name. Tokens are stored encrypted in the key store (`kickTokens`, `youtubeTokens`) and refreshed a minute before they expire. Kick’s app registration needs its event subscription capability for the app token that receives chat. User OAuth scopes: Kick `user:read channel:read chat:write moderation:ban` (the last for /ban, /timeout and /unban, `src/main/kick-moderation.ts`); Google `youtube.force-ssl` only. Moderation commands (`src/shared/moderation.ts`) go to the chat being sent to: Kick names users by id, looked up as a channel slug; YouTube by channel id, which DGGr learns from the names in the chat it reads (`YouTubeChatReader.channelIdOf`), and lifting a YouTube ban needs the ban id from when DGGr made it (`src/main/youtube-moderation.ts`, 200 quota units per action).
- **Sending** (`src/main/external-send.ts`): Kick `POST /public/v1/chat` (`type: user`, the channel being read); YouTube `liveChatMessages.insert` into the live chat being read (20 quota units). Limits: Kick 500 characters, YouTube 200. The returned id is the line's key, so the line shows at once and the copy that comes back through reading is dropped.
- **Where the message box sends** (`ExternalChatPrefs.sendTarget`, rules in `shared/external-chats.ts`): destiny.gg, Kick, YouTube or "All". A chat can be sent to when it's shown, "Send messages here" is on and the user is signed in; otherwise the target falls back to destiny.gg. The icon at the start of the input (`ui/send-target.ts`) shows the target (DGGr's icon for "All") and cycles on click; Ctrl+. cycles the chats, Ctrl+Shift+. turns "All" on and off. The user can change or turn off both in Settings › Power user › Shortcuts (`ExternalChatPrefs.shortcuts`): stored by physical key (`KeyboardEvent.code`, e.g. `Ctrl+Shift+Period`), they need Ctrl, Alt or Win (or an F key), and DGGr's own keys (`RESERVED_SHORTCUTS`, and Ctrl with a key giving `+ = - 0`, which zoom) are refused. The chat window handles them; View › Chat Sources shows them. Whisper conversations send only to destiny.gg. They hide the destination selector and ignore its shortcuts and menu commands. Returning to public chat restores its selected destination. Poll votes and commands sent to “All” go to destiny.gg.
- **Keys at rest:** `safeStorage`'s async API (`encryptStringAsync`/`decryptStringAsync`); a value is saved again when the system asks for re-encryption. Memory changes only after the file is written. Saves and system re-encryption respect later replacements and deletions. Requests for the same signed-in service share one pending token refresh, and signing out discards results from that session. During an ordinary user-token refresh, Kick can confirm that the grant is invalid or return a token with fewer permissions than DGGr requires. Either response clears the matching local Kick sign-in, displayed Kick messages in every open window and saved Kick sender mutes. The user's app keys and channel preferences remain available. Transient errors leave the saved data intact. A late refresh from a previous sign-in cannot clear its replacement.
- **My channel / My stream** (`src/main/own-channel.ts`, `mode: 'mine'`): with a sign-in, Kick's `GET /public/v1/channels` (no name) gives the user's channel, which is then read as above; YouTube's `liveBroadcasts.list` (`broadcastStatus=active`) gives the live broadcast's video id, read with the API key as above. For YouTube DGGr looks again every 5 minutes (1 quota unit), which catches going live and the next stream.
- **Not yet:** Android.

## Extension points

### Emote providers (custom emotes)

`core/emotes/registry.ts`:

```ts
interface EmoteProvider {
  readonly id: string;
  load(): Promise<Emote[]>; // called at start and when assets refresh
  stylesheets(): string[]; // CSS needed by css-rendered emotes
}
```

- `chat.emotes.addProvider(provider)`. A provider added later overrides earlier ones for the same prefix.
- The registry tracks load success by provider. Reconnects retry a failed destiny.gg load even when cached or skin emotes can still be drawn.
- `Emote.render`: `'css'` is drawn by a stylesheet keyed on `.emote.<prefix>`, the way dgg does it. `'image'` is drawn from `image.url` with inline size.
- `setDisabled(prefixes)` hides emotes, which then render as plain text.
- Tier/Patreon permissions come from `minimumSubTier`/`patreonOnly`, enforced by `canUse`/`usableBy`, for both rendering and autocomplete.

If an emote or flair stylesheet fails to load, the last working stylesheet stays in use. Reconnecting retries the failed stylesheet and can reuse the loaded metadata.

### New-version notices

`ui/update-check.ts` checks GitHub for the latest release shortly after startup, every six hours, when the desktop window reopens or Android resumes, and when Settings opens. Overlapping checks share one request to the allowlisted `api.github.com` endpoint. On Android, a resumed app looks up GitHub again only if the last answer is over 10 minutes old (a release already known is shown at once); GitHub allows 60 anonymous requests an hour per IP address, which mobile networks share. Release and published-policy checks serialize their GitHub REST lookups across open windows. Both native HTTP bridges return GitHub’s retry and reset headers. The checkers share a local retry deadline, including after a restart. They wait for `Retry-After` or the exhausted quota’s `X-RateLimit-Reset`, and back off from one minute on repeated secondary limits that give no deadline. The cached release and policy documents remain available. [GitHub REST API rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)

`core/releases.ts` compares versions, reads the release summary and builds the release link from the tag.

A release found while the app is hidden waits for the window to become visible. Showing the pop-up records its tag in `AppPrefs.releaseNotified`, so opening Settings, reopening the window or restarting DGGr can announce each release only once. The banner and download link stay in Settings while a newer release is available.

If a later check finds a different latest release, DGGr closes the open notice for the previous one and refreshes the Settings banner.

**Update** in either location starts one shared installation attempt. The renderer sends the displayed tag through `installRelease`. The main process or Android plugin fetches current public release metadata directly from the DGGr repository, requires a newer published version and the exact asset for the installation, streams its bytes into a private staging area and checks both byte count and SHA-256 against GitHub. The binary download uses HTTPS with restricted redirect hosts and no account cookies. Release checks alone never start an installation.

Windows installer builds and macOS builds open their platform installer. Debian installations use the system package manager. A writable Windows portable, Linux AppImage or extracted Linux archive updates its existing launcher and restarts. Release APKs go through Android’s system installer, which asks the user to confirm. If a download or handoff fails, both entry points show the result and allow a retry.

### Skins

`core/skins/` holds the skin format, its validation (`parseSkin`) and the CSS it generates (`skinCss`), all pure and unit-tested. `ui/skins.ts` applies the skin in use: its stylesheet, the background layer and the skin emote provider. `ui/menus/skin-menu.ts` is the editor. Skins are data, never CSS, so imported files can't inject anything. See [SKINS.md](SKINS.md).

### Message sources (other chats)

The desktop readers publish `ExternalChatMessage` through the bridge. The renderer checks each message with `normalizeExternalMessage`, then renders an `ExternalMessage` in the same public timeline used by destiny.gg. `DggSource` handles the destiny.gg protocol. [External message contract](../src/shared/external-chats.ts) · [Desktop chat integrations](#other-chats-power-users-desktop)

### Settings

Chat settings (`core/settings.ts`) **must keep the website's keys and value types**, because they sync to the destiny.gg profile. For example, select values are stored as strings, and `showremoved` falls back to `1` when unset. Put app-only preferences under different localStorage keys and never upload them.

`core/settings-sync.ts` writes local changes immediately and queues the latest profile snapshot behind any in-flight save. The pending marker survives a failed upload and is cleared when that snapshot is acknowledged. Profile reads wait for the in-flight save, and a login change discards unsent snapshots for the previous session.

## Android

The Android app ([ANDROID.md](ANDROID.md)) runs the same `src/renderer` in a Capacitor WebView:

- `src/android/bridge.ts` implements `DesktopBridge` on top of a native plugin (`android/app/src/main/java/dggr/android/app/DggNativePlugin.java`).
- That plugin takes the main process's role: the websocket with the dgg Origin and cookies, allowlisted HTTP, and the login cookie store.
- `DggWebsiteLogin` opens the Android sign-in page in a separate WebView profile without the Capacitor bridge. The native side verifies the site session and returns only the outcome to the renderer. The login profile is cleared when the window closes and on the next start after an interruption.
- The renderer doesn't know which platform it's on. Phone-specific behaviour is kept to `html.platform-android` styles and `touchFirst()` (no auto-focus on touch devices).

## About DGGr

Settings on both platforms and the desktop Help menu open the same About panel. It reads the installed version from the native `appInfo()` bridge. Both builds bundle `TERMS.md` and `PRIVACY.md` for offline reading. A separate daily check uses the native HTTP bridge to read those two files from the DGGr repository’s `main` branch on `api.github.com`, including in Store builds. Local state keeps the last attempt and the published documents so a restart or an unsuccessful request preserves the reader and its notice history. If both documents change, the app offers both in one notice when a window is visible. Downloaded Markdown is rendered as DOM text and approved elements. Only the YouTube Terms link in the Terms document can open the system browser.

## Build

`scripts/build.mjs` uses esbuild to produce `dist-app/`: `main.js` (CJS, node), `preload.js` and `cookie-preload.js`, and `renderer/app.js` (IIFE, browser). It also copies `index.html`, `styles/`, `pages/` and the icon. `electron-builder` packages `dist-app/**` + `package.json`.

## Notable decisions

- **Own client instead of the embed (v2):** needed for custom emotes, changed emote behaviour and multi-chat. The embed (v1) couldn't be extended.
- **dgg CSS loaded at runtime, not copied:** the website's design/CSS is CC BY-NC-ND, so redistributing or modifying it isn't allowed. Loading it from their CDN at runtime is fine, and it stays current.
- **Socket in the main process:** it needs to send cookies and Origin exactly like the website. That's not possible from a cross-origin renderer.
- **No React / no UI framework:** the user's explicit requirement. `ui/dom.ts › h()` is the only DOM helper.
- **No ESLint yet:** typescript-eslint doesn't support TypeScript 7. `tsc` strict, with `noUnused*`, plus Prettier cover the basics.
