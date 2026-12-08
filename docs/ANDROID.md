# DGGr for Android (prototype)

Status: **prototype**. Reading and sending chat, website sign-in, and login keys work on a phone. See [What's missing](#whats-missing) for desktop features that are still pending.

## How it works

The Android app reuses the chat client unchanged. Only the platform layer is new:

- **`src/renderer/`**, the same chat client as desktop (vanilla TypeScript and DOM), runs in an Android WebView through [Capacitor](https://capacitorjs.com) 8. Capacitor is a native shell, not a UI framework.
- **`src/android/`** is the web side of the Android platform layer:
  - `bridge.ts` implements `window.dggDesktop` (the `DesktopBridge` contract from `src/shared/ipc.ts`), so the chat client doesn't know it's on a phone.
  - `native.ts` is the typed handle to the native plugin.
  - `login-dialog.ts` is the login sheet for the destiny.gg sign-in page, login keys, session cookies and QR transfer.
  - `draft.ts` decides what of the unsent message to keep while the app is away, and when to put it back.
  - `resume.ts` decides whether to reconnect when the app comes back on screen.
  - `back.ts` makes the Android back gesture close the innermost sheet, menu or whisper before leaving the app.
  - `prefs.ts` holds app-only preferences (rule 12: written on every change, validated on load).
  - `android.css` is the phone layout: 44px touch targets, bottom-sheet menus, safe-area insets and 16px inputs.
- **`android/`** is the native project (Gradle). `DggNativePlugin.java` does what the desktop main process does:
  - the chat websocket, sending `Origin: https://www.destiny.gg` and only the right cookies (the login key wins over `sid`, as in `auth-cookies.ts`);
  - HTTP limited to the same `ALLOWED_HOSTS` as `src/main/http-proxy.ts`;
  - the login (`startWebsiteLogin`, `setLoginKey`, `setSessionCookies`, `logout`, `savedLogin`);
  - opening links in the browser;
  - the user's skins (`skinsList`/`skinsSave`/`skinsRemove`, files in the app's private storage) and the system pickers for exporting, importing and choosing skin images (see [SKINS.md](SKINS.md)).

  `DggCookieJar.java` is the destiny.gg-only cookie store. Cookies with an expiry are kept in app-private storage; session cookies stay in memory only. There's one jar (and one set of HTTP clients) per app process, so a rebuilt activity keeps the session.

Storage and backup:

- **Settings:** chat settings and app preferences live in the WebView's `localStorage`. `src/android/storage.ts` mirrors writes and deletions to native storage (`dggr_webstorage`, written at once) and restores them before the chat starts. This preserves the latest choices and keeps deleted values from reappearing if the WebView was stopped before it flushed its storage.
- **Unsent message:** when DGGr leaves the screen, a message being written is saved natively (`draftSet`, its own `dggr_draft` file), so it's back in the input if Android closed the app meanwhile (`src/android/draft.ts`, `restoreDraft` in `bridge.ts`). It's deleted as soon as DGGr is on screen again: the text is in the input by then. Covered by [PRIVACY.md](../PRIVACY.md).
- **Backup:** Android backup and device transfer include settings, but never the destiny.gg login (`dggr_cookies`) or an unsent message (`dggr_draft`). See `res/xml/backup_rules.xml` and `data_extraction_rules.xml`.

Security properties carried over from desktop:

- The web view's CSP still has `connect-src 'none'`. Every request goes through the native plugin, and cookies and keys never reach JavaScript.
- Capacitor's plugin-call logging is off (`loggingBehavior: "none"`), because debug builds would otherwise write call arguments, a pasted key included, to logcat. Remote WebView debugging is available only in debug builds.
- Links open in the system browser, http(s) only.

Desktop-only behaviour is switched off by the `platform-android` class or `touchFirst()` (coarse pointer). For example, fields aren't auto-focused, so the keyboard only opens when you tap a field.

**Message actions.** Long-press the text of a public destiny.gg message and choose **Report to destiny.gg…** to review an email draft. Long-press the sender instead to open their user card, which also offers the report for that message. With a hardware keyboard, focus the message and press Shift+F10 or the Menu key.

**Link previews:** tap a YouTube or supported image link to preview it, then tap it again to open it in the browser. For an X post, choose **Load X post** in the privacy notice to open its official widget, or **Open on X** to use your browser. Tap elsewhere to dismiss the preview. Other links open on the first tap. **Preview images from any site** in Settings enables previews for HTTPS image links outside the supported hosts.

**Background:** by default DGGr has no background connection. When the app is left, `DggNativePlugin.handleOnPause` closes the websocket, and `wsConnect` is refused until the app is opened again, so there are no reconnect loops and no logins in the background. On return, the web side reconnects once. The upload file picker doesn't count as leaving.

Leaving means `onStop`, not `onPause`: a permission dialog or the recents screen only pauses DGGr while the chat is still visible, so it keeps the connection.

**Network:** `DggNativePlugin` watches the default network (`ConnectivityManager`) and reports it (`networkState`, `network` events). While there's no network, the chat doesn't retry a dropped connection. It connects once as soon as the network is back (see [PROTOCOL.md](PROTOCOL.md#reconnect--backoff-srcrenderercoresourcets)). A different default network (Wi-Fi to mobile data, or back after a loss) comes with `changed: true`, and the bridge reconnects an open connection right away: the socket belongs to the old network and would otherwise look connected until OkHttp's ping failed. The first report, the network the app started on, isn't a change.

**Back from the background:** the bridge tells the chat (`Chat.setAppActive`). While away, the main chat isn't scrolled for each new line, and its scrollback stays bounded: at `maxlines` if you were at the bottom, at `maxlines` + 500 if you had scrolled up. Coming back after a minute or more, or after your place was trimmed, shows the latest messages. A shorter trip out of the app keeps your place.

**Coming back after a long time:**

- **Reclaimed renderer.** Android may kill the web view's renderer process to free memory while DGGr is in the background, even while the app process lives on (for example with "Stay connected"). Capacitor doesn't handle that, and an unhandled renderer death kills the app. `MainActivity` handles `onRenderProcessGone`: it closes the connection (`DggNativePlugin.pageGone`) and recreates the activity, which builds a fresh page that restores settings from durable storage and connects again. A rebuild in the background keeps `paused`/`visible` and, with "Stay connected", the service, so the new page stays disconnected (default mode) and knows it's away: `appState` events are kept until the page listens. A renderer that dies again within 10 s of a rebuild closes the app instead of looping.
- **Silent socket.** With "Stay connected", the socket can die while the phone sleeps without either side noticing; OkHttp's 30 s ping only catches it up to a minute later. On return, `appState` carries `silentMs`, how long the socket has had nothing from the server, and the bridge reconnects if that's a minute or more (`src/android/resume.ts`). The main chat gets joins, quits and messages every few seconds.

**Settings › Stay connected in the background** (`closeToTray`, off by default) starts `ChatConnectionService`, a `remoteMessaging` foreground service with an ongoing "DGGr is connected to chat" notification, while the app is in the background, and stops it on return. Android 13+ asks for notification permission when it's turned on, or when a notification option is, never on start.

**Notifications** for mentions and whispers are off by default. Settings only lets you turn them on while "Stay connected in the background" is on, because without a background connection there's nothing to deliver them; destiny.gg has no push. The chat decides what's notification-worthy, as on desktop (a highlighted line or a whisper). The bridge only shows it while DGGr is in the background, as Android reports it (`appState`); the page's own focus isn't reliable in the WebView. `DggNativePlugin.notify` shows it in the "Mentions" or "Whispers" channel, and tapping it opens the app at that whisper or mention (`notificationClick`). A mention notification carries the line's md5. The tapped line, and the 30 lines before it, aren't trimmed while you're away (up to 1500 lines past `maxlines`). The tap scrolls it into view instead of to the latest messages. If Android had closed the app, the line is gone and the app opens at the latest messages. Notification ids are seeded from the clock, so after a restart a new notification can't replace an old one still in the shade. "…only from people I've tagged" limits each kind to senders you tagged with `/tag`; the chat marks each notification `tagged`, and the bridge filters it.

**In-app website sign-in.** Choose **Log in › Website › Open sign-in page**. DGGr opens the official destiny.gg sign-in page in a dedicated native WebView with the standard Android WebView user agent. Choosing Google closes the WebView and starts a fresh destiny.gg sign-in in your default browser. When you return to DGGr, enter a destiny.gg login key, paste your destiny.gg session cookies, or scan a desktop login QR code. Other supported providers can sign in within the app. The sign-in WebView uses an isolated AndroidX WebKit profile and has no access to the Capacitor bridge. Once destiny.gg returns to the profile page, the native plugin validates the session with `/api/chat/me` before saving its cookies in `DggCookieJar`. Sign-in browser data is cleared when the flow finishes or is cancelled. The app also clears leftovers on startup if it closed during sign-in. Use session cookies, a login key or a QR code from desktop if your WebView cannot isolate the sign-in profile or your provider blocks embedded sign-in.

**Log in from the desktop (QR):** DGGr on a computer shows its login as a QR code (**File › Log In on Your Phone…**). `src/shared/phone-login.ts` encodes it as `dggr-login:1:` + base64url JSON of the session cookies or the login key, plus an expiry. The phone scans it with `scanLoginQr` (Google's code scanner in Play services; no camera permission), checks it with the same module and saves it through `setSessionCookies`/`setLoginKey`.

- The scanner processes images and QR contents on-device. Google receives SDK diagnostics such as device and app information, identifiers, usage and performance metrics. See [Google’s ML Kit data disclosure](https://developers.google.com/ml-kit/android-data-disclosure).
- **Security:** the code is shown only on request, hides after 60 s or on blur, is excluded from screen captures (`setContentProtection`), and is rejected by the phone after 2 minutes.
- **The expiry is DGGr's own:** destiny.gg's `rememberme` cookie is a stateless token the site can't revoke.
- **Desktop code generation:** only the main process makes the code, and only for its own window. The chat UI can only open that window.

**Whispers with a login key.** You can open whispers as they arrive and send them with `/w`. The whisper inbox comes from the website API and needs a website session. You can get one through in-app sign-in, by entering session cookies, or by scanning a desktop sign-in that used a website session.

**Uploads.** With kappalol.com or Litterbox selected, the Android upload button:

1. opens the system file picker (`uploadFile` in `DggNativePlugin`);
2. streams the file to the host's own upload API:
   - kappalol.com: `POST /api/upload`, field `file`;
   - Litterbox: `POST resources/internals/api.php`, `reqtype=fileupload`, the `DGGr` User-Agent, and `time` from the user's "Litterbox keeps files for" setting (1h by default, the site's default);
3. passes the response through the same `extractUploadLinks()` as desktop, so only links in that host's format reach the message.

Choosing Imgur opens its upload page in the default browser on both Android and desktop. The user copies the link into chat.

With **Upload pasted images and videos** on, an image or video pasted into the message box goes the same way without the picker. The bridge normalizes the filename just as on desktop and sends the bytes as base64 to `uploadBytes` (at most 25 MB a file, since it passes through memory). Java checks the name and type again, and the links of every pasted file go into the message together. With Imgur chosen, a paste only shows a note asking for kappalol.com or Litterbox. Whether a paste carries the image depends on the keyboard and the app it was copied from: an image copied to the clipboard and pasted with long-press › Paste reaches the page as a file; images a keyboard inserts (Gboard's clipboard, GIFs, Emoji Kitchen stickers) arrive through the keyboard's rich-content route instead. The web view doesn't declare image support itself, so `DggWebView` (used through `res/layout/capacitor_bridge_layout_main.xml`, which replaces Capacitor's layout) adds `image/*` and `video/*` to `EditorInfo.contentMimeTypes` while `setPasteUpload` has a receive-content listener set, and hands `commitContent` to it. The listener copies the file at once (the keyboard's permission can end) and uploads it like `uploadBytes`, reporting through the `keyboardUpload` event. Android 12 and newer; with the setting off, or Imgur chosen, nothing is declared and the keyboard says DGGr doesn't take images.

## Building

Requirements:

- Node 22+.
- The Android SDK (platform 36 and build tools; Gradle downloads what's missing).
- JDK 17–25. Android Studio's bundled `jbr` is used automatically; set `JAVA_HOME` to override.
- Gradle 9.5.1 and AGP 9.2.1. The wrapper downloads Gradle if it isn't cached.

```sh
npm run android:icons   # launcher icons + splash from build/icon.png (after changing the icon)
npm run android:apk     # web bundle (dist-android/) → cap sync → Gradle assembleDebug
npm run android:release # same, signed release build (needs the release key; see Releases)
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

`npm run android:web` only rebuilds the web bundle and syncs it into the Android project. Open `android/` in Android Studio to run it on a device or emulator from there.

`android/local.properties` holds your SDK path (`sdk.dir=C\:/Users/<you>/AppData/Local/Android/Sdk`). It's local and not committed; Android Studio writes it for you.

### Testing in the emulator

```sh
emulator -avd <name> -no-window -no-audio      # or start it from Android Studio
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n dggr.android.app/.MainActivity
adb shell screencap -p /sdcard/s.png && adb pull /sdcard/s.png
```

In Git Bash, set `MSYS_NO_PATHCONV=1` so `/sdcard/...` isn't rewritten. Pass Windows paths (`C:/...`) for local files.

Checked so far, in the emulator (Android 17, 1080×2400):

- guest chat: history, live messages, emotes, flairs, polls, pinned message;
- status bar and gesture-bar insets;
- input above the keyboard;
- emote picker and settings as bottom sheets;
- login sheet;
- back closing sheets without leaving the app.

**Not checked, because it needs an account:** logging in with a key or cookies, sending messages and whispers.

### Releases

The release workflow (`.github/workflows/release.yml`, job `android`) builds `DGGr-X.Y.Z-android.apk` on every version tag and attaches it to the draft release with the desktop installers.

It's **signed with the DGGr release key**, so each release installs over the previous one and keeps your login and settings.

Tap **Update** in the release notice or the banner at the top of Settings. DGGr downloads the APK into its private cache, checks the GitHub digest, package ID, signing certificate and newer Android version code, then opens the system installer. If prompted, allow DGGr to install apps from this source and return to DGGr. Confirm the update in Android. A cancelled update can be retried from Settings. A debug build uses a different signing key and cannot upgrade in place to the public release APK.

- **On GitHub:** the key is in the repository's Actions secrets: `ANDROID_KEYSTORE_BASE64` (the PKCS12 keystore), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`dggr`) and `ANDROID_KEY_PASSWORD`.
- **On the maintainer's PC:** it's in `%USERPROFILE%\.dggr-signing\`. `android/keystore.properties` (git-ignored, paths only) points Gradle at it, so `npm run android:release` builds the same signed APK locally.
- **Back up that folder** (e.g. in a password manager). Losing the key means future releases can't update existing installs.
- **Debug builds** (`npm run android:apk`) still use the machine's debug key. Switching between a debug build and a release build on one phone needs an uninstall.

## What's missing

Next phases, in [ROADMAP.md](ROADMAP.md):

- Checking a login key with the chat server before saving it. Desktop does this; Android saves the key and reports it if chat rejects it.
- "Share to DGGr" from other apps (the upload button and file picker already work), and Imgur with its own app key.
- Tap-to-show emote names.
- Google Play, maybe later. Signed APKs are already in GitHub Releases.
- Encrypted cookie storage (EncryptedSharedPreferences / Keystore).
