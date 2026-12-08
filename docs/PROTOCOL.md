# destiny.gg chat protocol (as used by this client)

Reference for how destiny.gg chat works on the wire. It was derived from the official client ([destinygg/chat-gui](https://github.com/destinygg/chat-gui)) and checked against the live server. When behaviour here and in the official client disagree, the official client wins. Check its current source, or the deployed bundle linked from `https://www.destiny.gg/embed/chat`.

## Connection

|           |                                                                                                                                                                  |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| URL       | `wss://chat.destiny.gg/ws` (taken from the page config, see below)                                                                                               |
| Origin    | must be `https://www.destiny.gg`                                                                                                                                 |
| Auth      | cookies `sid` (session) and `rememberme` (long-lived), domain `.destiny.gg`                                                                                      |
| Login key | cookie `authtoken=<key>`, used by the server when there is no `sid`. Keys are created at destiny.gg › Profile › Developer and are alphanumeric, 10–64 characters |
| Guest     | connect without cookies; you receive `ME null`                                                                                                                   |

`rememberme` is turned into a fresh `sid` by the website on a normal page load. Before every (re)connect, the app loads `https://www.destiny.gg/embed/chat` with the session cookies (`src/main/main.ts › loadClientConfig`), so the session stays alive, as it does on the website.

In this app the socket lives in the **main process** (`src/main/dgg-socket.ts`). It sends the cookies, the Origin and a regular Chrome user agent. The renderer only sees text frames.

### Reconnect / backoff (`src/renderer/core/source.ts`)

Same rules as the official client:

- A connection counts as healthy only after it stays open for **5 s**.
- Retry delay = `500ms + random * (min(60s, 3s * 2^attempts) - 500ms)`; attempts reset after a healthy connection.
- Close code **1001** (Cloudflare cycling) after a healthy connection → reconnect within `random * 1s`, with no countdown.
- After `ERR toomanyconnections` or `ERR banned`, don't retry.

DGGr measures the five-second threshold with a monotonic clock, so wall-clock adjustments leave retries unaffected. The desktop and Android transports send WebSocket control pings every 30 seconds so they can detect a silent network drop and reconnect.

**Offline (deviation, Android):** the website keeps retrying while the device has no network. On Android the native side reports network loss and return (`DggSource.setOnline`). While offline, a dropped connection isn't retried, because each retry would fetch `/embed/chat` and open a socket for nothing. When the network is back, it connects once, straight away. This doesn't happen after `toomanyconnections`/`banned` or an intentional disconnect.

**Stale socket (deviation, Android):** an open connection is replaced without waiting for a failed ping when the device switches to a different network, or when DGGr comes back on screen and the socket has had nothing from the server for a minute or more (`src/android/resume.ts`). Either way the reconnect replays history, so nothing is lost.

**Quiet reconnects (deviation, Android):** closing the connection because the app left the screen, and reconnecting on return or after a network switch, don't add the official client's "Disconnected.", "Connecting to …" and "Connected as …" lines (`Chat.pauseConnection`, `Chat.reconnect({ quiet: true })`). They're deliberate, and a red "Disconnected." as the newest line after every app switch looked like a fault. A reconnect that fails (a retry is scheduled) or finds no network is reported as usual.

DGGr reports an intentional disconnect and clears the connection state in the shared client. Both transports close silently on request. DGGr also discards any connection still waiting on client configuration.

## Frames

Every frame is `EVENTNAME <payload>`. The payload is JSON when it parses, otherwise raw text (`src/renderer/core/protocol.ts`).

### Server → client

Most user-carrying payloads include a user object: `{ id, nick, roles[], features[], createdDate, watching: {platform,id}|null, subscription: {tier, source}|null, patreonMember, photo }`. Timestamps are unix **milliseconds**.

| Event                                      | Payload / meaning                                                                                                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ME`                                       | your user object, or `null` for a guest                                                                                                                 |
| `HISTORY`                                  | array of raw frame strings (recent `MSG`s, etc.), replayed in order                                                                                     |
| `NAMES`                                    | `{ users: [user], connectioncount }`, the full user list                                                                                                |
| `JOIN` / `QUIT`                            | user (+ `timestamp`)                                                                                                                                    |
| `USERSDELTA`                               | `{ users?: [user], removed?: [user] }`, batched joins/quits                                                                                             |
| `MSG`                                      | user + `{ timestamp, data }`                                                                                                                            |
| `PRIVMSG`                                  | whisper to you: user + `{ timestamp, data, messageid }`                                                                                                 |
| `PRIVMSGSENT`                              | your whisper was delivered                                                                                                                              |
| `PIN`                                      | user + `{ uuid, timestamp, data }`; `data: ''` = unpinned                                                                                               |
| `MUTE` / `UNMUTE` / `BAN` / `UNBAN`        | moderator user + `{ data: targetNick, timestamp, duration? (seconds) }`. `UNMUTE` by System (id `-1`) = lifted by a sub/donation                        |
| `SUBONLY`                                  | `{ data: 'on'                                                                                                                                           | 'off', tier?, nick? }` |
| `BROADCAST`                                | `{ data, user?, uuid, timestamp }`                                                                                                                      |
| `DEATH`                                    | user + `{ data, duration, timestamp }`. Someone used `/die`, or a death trigger                                                                         |
| `ERR`                                      | `{ description, ... }`. See `ERROR_STRINGS` in `core/strings.ts`. Extras: `muted` → `muteTimeLeft` (s); `submode` → `tier`; `bannedphrase` → `filtered` |
| `POLLSTART`                                | `{ canvote, myvote, weighted, hidden, start, now, time(ms), question, options[], totals[], nick, totalvotes }`                                          |
| `VOTECAST`                                 | `{ vote (1-based), quantity }`                                                                                                                          |
| `VOTECOUNTED`                              | `{ vote }`, your vote was accepted                                                                                                                      |
| `POLLSTOP`                                 | `{ totals?, totalvotes? }`, the final totals for hidden polls                                                                                           |
| `SUBSCRIPTION`                             | `{ user, tier, tierLabel, amount, streak, data, timestamp, expirationTimestamp, uuid }`                                                                 |
| `GIFTSUB`                                  | as above + `recipient` (user), `fromMassGift`                                                                                                           |
| `MASSGIFT`                                 | as above + `quantity`                                                                                                                                   |
| `DONATION`                                 | `{ user, amount (cents), data, audio? (TTS url), timestamp, expirationTimestamp, uuid }`                                                                |
| `XPOST`                                    | `{ handle, text, url, timestamp, expirationTimestamp, uuid }`                                                                                           |
| `VESTABOARD_LEAD` / `_HOURLY` / `_RESET`   | `{ submitter, total (cents), designId, characters (6×22 codes), artist, contributors[{name, amountCents}], isNewDesign, ... }`                          |
| `SPOTLIGHT` / `UNSPOTLIGHT` / `SPOTLIGHTS` | spotlighted message `{ key, spotlightedBy, user, data, ... }` / `{ key }` / list on connect. `key` = message hash (below)                               |
| `PAIDEVENTS`                               | array of raw frame strings: the current event-bar contents                                                                                              |
| `UPDATEUSER`                               | your user object changed (e.g. you subscribed)                                                                                                          |
| `ADDPHRASE` / `REMOVEPHRASE`               | `{ data: phrase }` (mods)                                                                                                                               |
| `REFRESHCHATASSETS`                        | `{ cacheKey }`: reload emotes and flairs                                                                                                                |
| `RELOAD`                                   | the client should reload (the app reloads its UI after a random 4–34 s)                                                                                 |
| `PING`                                     | reply `PONG` with the same payload                                                                                                                      |

### Client → server

| Frame                                    | Payload                                                          |
| ---------------------------------------- | ---------------------------------------------------------------- |
| `MSG`                                    | `{ data }`                                                       |
| `PRIVMSG`                                | `{ nick, data }`                                                 |
| `CASTVOTE`                               | `{ vote: "<n>" }`                                                |
| `STARTPOLL`                              | `{ weighted, hidden, time, question, options[] }`                |
| `STOPPOLL`                               | `{}`                                                             |
| `MUTE`                                   | `{ data: nick, duration? }` where duration is in **nanoseconds** |
| `BAN`                                    | `{ nick, reason, duration? (ns) \| ispermanent: true, banip }`   |
| `UNMUTE` / `UNBAN`                       | `{ data: nick }`                                                 |
| `SUBONLY`                                | `{ data: 'on', tier }` or `{ data: 'off' }`                      |
| `PIN`                                    | `{ data }` (`''` to unpin)                                       |
| `BROADCAST`, `ADDPHRASE`, `REMOVEPHRASE` | `{ data }`                                                       |
| `RELOADUSERS`                            | `{}`                                                             |
| `DIE`                                    | `{ data: '' }`                                                   |
| `SPOTLIGHT`                              | `{ nick, messageTimestamp, data }`                               |
| `UNSPOTLIGHT`, `REMOVEEVENT`             | `{ data: key or uuid }`                                          |
| `PONG`                                   | the `PING` payload                                               |

Message hash (spotlight key, dedup): `md5("" + timestampMs + (userId ?? "") + text)`.

## Client behaviour worth knowing

DGGr deliberately preserves the Amazon URL a user posts, including any existing `tag`, other query parameters and fragment. The official web client runs an [Amazon Associates tag injector](https://github.com/destinygg/chat-gui/blob/master/assets/chat/js/formatters/AmazonAssociatesTagInjector.js). Amazon restricts the use of affiliate links in installed client software. [Amazon Associates Program Policies](https://affiliate-program.amazon.com/help/operating/policies)

- **Combos:** a `MSG` whose text (minus any `/command`) is an emote the author can use, and equals the previous line's text, turns the previous line into (or extends) a combo. Any other new line completes the combo. `data-combo-group` is `x2/x5/x10/x20/x30/x50`.
- **Whisper tabs:** sending from a conversation uses `PRIVMSG` with that recipient’s nickname. The public tab has its own internal identifier, so a recipient named `Main` also gets a private conversation.
- **Own messages:** shown immediately, then matched against the server echo by nick + text (`unresolved`). Sending an emote-only line skips the local echo, so combos work. When a pending line leaves scrollback, its next server echo can be displayed as a regular message.
- **Rejected messages:** after `ERR` with one of `MESSAGE_REJECTED_ERRORS`, the newest pending own message is the rejected one. This app marks it as failed.
- **Notifications (deviation):** the website shows browser notifications based on the synced settings `notificationhighlight`/`notificationwhisper`. This app instead uses its own app-only preferences (on by default) and native notifications, and leaves those synced values untouched.
- **Missed mentions (deviation):** the website never notifies for `HISTORY`. DGGr notifies for history lines that mention you and are newer than the newest line it had seen, because they arrived while the connection was down. Lines it had already seen, and everything on the first connection, stay silent.
- **Opening a mention notification (deviation):** the notification carries the line's md5 (`NotificationClick.ref`). Clicking or tapping it scrolls that line into view and flashes it if it's still in the scrollback; otherwise it opens at the latest messages.
- **Link previews (Android deviation):** the website shows previews on hover. On Android, tap a link with an available preview to show it, then tap the same link again to open it in the browser. Links that don't qualify for a preview open on the first tap.
- **Link preview retries (deviation):** DGGr keeps successful previews for reuse across messages. A failed preview can be retried by dismissing and reopening it.
- **Scrollback (deviation):** reconnect history follows the latest lines only if the chat was already following them. Switching chat tabs keeps the reader's position, and resuming live chat trims any excess lines that accumulated while reading.
- **Message focus (deviation):** usernames and flairs are independent selections, including when their names match. Clicking a self-mention toggles that user once. The synced mention-focus setting applies immediately to the current selection.
- **Member list and user cards:** a presence batch applies departures before joins and redraws an open list once. Profile updates move a present member to their current role or tier. A user card takes its latest public message time from scrollback, including combos, and the returned log history.
- **Sent-message history** differs from the web client. Up stays on the oldest entry when it reaches the end of history. Down past the newest entry restores the draft and its selection. Arrow keys still move the caret between lines inside a multiline draft. Editing a recalled message, including by paste or IME, makes the edited text the current draft.
- **Autocomplete (deviation):** spaces, line breaks and tabs separate words in a draft. Completing a word keeps adjacent line breaks and tabs in place and updates the character count as you cycle through matches. When DGGr updates the draft, such as when it inserts an upload link, it clears the old suggestions and ends history browsing so they can't overwrite the edit.
- **Message context menus (DGGr addition).** Right-click a message on desktop, long-press it on Android, or focus the row and press Shift+F10 or the Menu key. The official client opens the user card on a username or mention and shows details for a chat emote. DGGr keeps these actions, along with normal link and selected-text menus. The official Spotlight action is still restricted to moderators. [Upstream user card](https://github.com/destinygg/chat-gui/blob/master/assets/chat/js/menus/ChatUserInfoMenu.js), [emote tooltip](https://github.com/destinygg/chat-gui/blob/master/assets/chat/js/menus/ChatEmoteTooltip.js) and [message actions](https://github.com/destinygg/chat-gui/blob/master/assets/chat/js/menus/ChatMessageActionMenu.js).
- **Reporting and local mutes (DGGr additions).** For a server-confirmed public destiny.gg `MSG`, guests and signed-in users can choose **Report to destiny.gg…** from the message menu or the sender’s card for that line. It previews an email to contact@destiny.gg for the user to send. Whispers, pending local messages and system events are ineligible. On desktop, the context menu on a Kick message or its sender offers **Report on Kick** for a verified source channel and **Mute in DGGr** for an identified Kick sender. Reporting opens the channel in the browser so the user can finish on Kick. Muting hides the sender’s Kick messages on this device.
- **X post previews (deviation).** A link to an X post offers a local notice on desktop and Android. Choosing **Load X post** opens X’s official widget in an isolated view. Hovering over the link makes no X request. The official chat client builds its own preview from a post-data response.
- **`/help` (deviation):** after the command list, the app adds a line saying feature requests and bug reports go to `rod_rod` by whisper (`src/shared/feedback.ts`).
- **`/host`:** `--title` and `--display-name` accept quoted values in both `--option value` and `--option=value` form.
- **Mute countdown (deviation):** DGGr uses the original timestamp and duration of a `MUTE` or `DEATH` frame to display the time left. The countdown also accounts for time while the app was suspended.
- **Votes:** while a poll runs, a message that is just a number in `1..options` is sent as `CASTVOTE`. DGGr checks the whole message, so `/me 2` remains a chat action. A poll snapshot with `myvote: -1` has no previous vote. The server’s `canvote` flag determines eligibility. Collapsed polls show the winner when voting ends.
- **Paid events:** X posts supply their message in `text`. When `PAIDEVENTS` replaces the strip, DGGr refreshes an open card if its event is still present. If the event has gone, DGGr closes the card and reveals the current pin.

DGGr saves committed changes to the device immediately (the website debounces list edits). Profile uploads use the same settings payload and run one at a time so an earlier request cannot replace the latest edit. If the profile read fails, DGGr retries the read on the next settings edit before attempting an upload.

Desktop extra windows read the shared settings cache once at startup and retain their in-memory settings when a reconnect sends a new `ME` frame.

## HTTP endpoints

All requests go through the main-process proxy (`src/main/http-proxy.ts`, allowlisted hosts). destiny.gg `POST`s need `X-CSRF-Guard: YEE`; the proxy adds `Origin`/`Referer`.

| Endpoint                                                                         | Notes                                                                                                                                           |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /embed/chat`                                                                | HTML; `<script id="chat-include" data-ws-url data-cache-key data-cdn data-ban-appeal-url data-profile-photos data-amazon-tags data-dgg-origin>` |
| `GET /api/chat/me`                                                               | logged in: the user; guest: 403                                                                                                                 |
| `GET/POST /api/chat/me/settings`                                                 | array of `[key, value]` pairs. Merge rules in `core/settings.ts › resolveSettings`                                                              |
| `GET /api/chat/userinfo?username=`                                               | `{ success, data: user + bio/gender/age }`; 404 if no such user                                                                                 |
| `GET /api/chat/stalk?username=&limit=`                                           | `{ success, data: { nick, lines: [{text, timestamp(s)}] } }`; **403 for guests**                                                                |
| `GET /api/chat/mentions?username=&limit=`                                        | `{ success, data: [{nick, text, date(s)}] }`; **403 for guests**                                                                                |
| `GET /api/chat/me/ban`                                                           | `"bannotfound"` or `{ username, reason, starttimestamp, endtimestamp }`                                                                         |
| `GET /api/messages/unread-count`                                                 | `{ data: { count } }`                                                                                                                           |
| `GET /api/messages/conversations?search=&last-timestamp=&last-id=`               | `{ data: { results[], more, nextPageOffset } }`                                                                                                 |
| `GET /api/messages/usr/{nick}/inbox`                                             | array `{ from, message, timestamp }` (also marks them read)                                                                                     |
| `POST /api/messages/msg/{id}/open`                                               | mark one whisper read                                                                                                                           |
| `POST /api/stream/host`, `/api/stream/unhost`                                    | `{ url, displayName, title }`, for HOST/mod roles                                                                                               |
| `{cdn}/emotes/emotes.json?_={cacheKey}`                                          | `[{ prefix, creator, minimumSubTier, patreonOnly?, image[{url,width,height,mime}] }]`                                                           |
| `{cdn}/emotes/emotes.css`, `{cdn}/flairs/flairs.css`, `{cdn}/flairs/flairs.json` | loaded at runtime, never copied into this repo                                                                                                  |
| `https://api-v2.rustlesearch.dev/anon/search?username=&channel=Destinygg`        | recent messages for the user card                                                                                                               |
| `https://www.youtube.com/oembed`                                                 | link previews                                                                                                                                   |

## The emote/flair stylesheet contract

destiny.gg's `emotes.css` and `flairs.css` draw emotes and flairs, including sprite animations, tier-specific effects and combo effects. They expect this DOM, which `src/renderer/ui/messages.ts` produces:

```html
<div class="msg-chat msg-user flair13 subscriber" data-username="nick">
  <time class="time" data-unixtimestamp="…">…</time>
  <span class="features"><i class="flair flair13"></i></span>
  <a class="user flair13">Nick</a><span class="ctrl">: </span>
  <span class="text"
    >…
    <div class="emote PEPE">PEPE</div>
    … <span class="chat-user">mention</span></span
  >
</div>
<div class="msg-chat msg-emote" data-combo="5" data-combo-group="x5">
  …<span class="text"><div class="emote PEPE">PEPE</div></span>
</div>
```

- `.user` carries the user's **colour flair** class, the lowest-priority flair with a colour. Sub-tier emote effects use `.user.flairNN ~ .text .emote.X`.
- The emote picker uses `.emote-item > .emote`, the emote card uses `.chat-menu-inner .emote-image > .emote`, and autocomplete uses `#chat-auto-complete .autocomplete-entry__emote > .emote`.
- These stylesheets must load **after** the app's stylesheet, as on the website. Otherwise app defaults override name colours.

## Login

- **Google sign-in on desktop and Android.** Selecting Google opens a fresh destiny.gg login in the system browser. Destiny.gg creates its OAuth state and receives the Google callback there. To finish in DGGr, enter a destiny.gg login key or session cookies, or scan a desktop login QR code on Android. DGGr never receives Google tokens from this flow.
- **Desktop in-app sign-in.** The app opens `https://www.destiny.gg/login?follow=/embed/chat`. When destiny.gg redirects to `follow`, the cookies are already set.
- **Android in-app sign-in.** A dedicated native WebView opens the same website login with `/profile` as its return path. DGGr validates the resulting website session against `/api/chat/me` and transfers only `sid` and `rememberme` into its native cookie store. See [Android sign-in](ANDROID.md#how-it-works).
- **One login method at a time:** the server prefers `sid` over `authtoken`, so a leftover/temporary `sid` would hide a valid key. The app sends chat only the key when one is saved, and each login method removes the other's cookies (`src/main/auth-cookies.ts`). Only `rememberme`, the key and app-set `sid`s persist across restarts; the website's own `sid` is a session cookie and is refreshed from `rememberme` on each start (the pre-connect `/embed/chat` request stores it).
- **Login key:** the app checks a key by connecting with only `authtoken=<key>` and reading `ME`: a user object means valid, `null` means ignored (`src/main/login-key.ts`). Website API calls (settings sync, whisper inbox) don't use the key, so they act as a guest.
- **OAuth can't log in to chat** (checked 2026-11-28 against destinygg/website and destinygg/chat): the chat server resolves `authtoken` through the website's `/api/auth`, which rejects any token issued to an OAuth client ("Only DGG Login Keys can be used"). OAuth tokens (`/oauth/authorize` → `/oauth/token`, scope `identify`) only work with `/api/userinfo`. The flow also mixes the client secret into the PKCE challenge, so a desktop app would have to ship its secret. A system-browser login through OAuth would need destiny.gg to accept OAuth tokens for chat first.
- **Twitch rejects embedded browsers** (`passport.twitch.tv/api/v1/auth_flow/start` → `400 {"error_code":5025}`, "browser not supported") before the password step. Don't try to get around Twitch's bot detection. Use **Log in with session cookies** instead: sign in with the system browser, then copy the `sid`/`rememberme` cookies. **Kick and X** can also refuse or stall sign-in inside the app. When the login window reaches Twitch, Kick or X (`x.com`/`twitter.com`), the app offers the session-cookie dialog, with "Try here anyway" to continue (`BLOCKING_PROVIDERS` in `src/main/main.ts`). The app sends Chromium's own `Sec-CH-UA` client hints; it no longer claims to be Google Chrome. Only the Electron token is removed from the User-Agent string.
