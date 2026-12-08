# Changelog

All notable changes to this project. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [SemVer](https://semver.org).

## [Unreleased]

### Changed

- You can load an official X post preview on desktop and Android. DGGr shows a privacy notice before contacting X for each post.
- Desktop and Android now use kappalol.com as the default upload site.
- Imgur uploads open in your default browser on desktop, as they do on Android. Copy the link into your message after uploading.
- Desktop and Android identify DGGr when uploading to Litterbox.
- Automated tests use local upload fixtures for Catbox and Litterbox.
- Google sign-in for destiny.gg opens in your default browser on desktop and Android.
- Amazon links open as posted, including any existing affiliate tag.
- Kick messages show a linked K mark and channel name. Screen readers announce the Kick channel. Messages expire from displayed history within 24 hours. Kick sign-in requests fewer permissions.
- On desktop, right-click a Kick message or sender to report it on Kick or mute the sender on this device. Manage muted senders in Settings. DGGr clears the local Kick sign-in, displayed history and mutes when Kick confirms authorization has been revoked or reduced.
- Release and policy checks respect GitHub’s retry times across open windows on desktop and Android.
- YouTube live chat is now available only in explicitly enabled desktop source builds. If you previously connected it, you can remove your saved credentials in Settings.

### Added

- The architecture guide now shows how messages reach the chat timeline on desktop and Android, including the optional Kick and YouTube Live connections on desktop.
- To report a public destiny.gg message, right-click it on desktop or long-press it on Android. Guests and signed-in users can review the email draft before sending. Shift+F10 or the Menu key opens the actions for a focused message.
- About DGGr shows the installed version, Terms of Service and Privacy Policy on desktop and Android. DGGr checks for published changes daily and lets you read them offline.
- Android users can sign in through the destiny.gg website inside DGGr. A website session enables settings sync and the whisper inbox.
- The privacy policy describes what the Android sign-in window stores and when DGGr clears it.
- The privacy policy explains the Android QR scanner’s diagnostic data. Software license notices are available offline in Settings.

### Fixed

- Collapsed polls show the winning option. Reconnecting to a poll keeps eligible voters able to vote, and a numeric `/me` action stays a chat message.
- X posts show their text and link in chat and in the event bar. When an event disappears on reconnect, its open card closes and the pinned message returns.
- Removing a Kick or YouTube key or signing out takes precedence over unfinished saves and token refreshes.
- User cards show the latest public message from local chat or log history. The member list updates roles and tiers while open and keeps people who leave and rejoin in one update.
- Selecting a flair and a username with the same name now focuses both independently. Mention focus follows changes to the chat setting immediately.
- On Windows, the Android test runner recognizes a connected test phone when an emulator is also listed.
- Whisper tabs hide the chat selector. Returning to public chat restores the selected destination. A whisper to a user named `Main` opens its own conversation.
- Pasting or editing a recalled message keeps the edited draft. The character counter updates as you cycle through completions.
- If one file in a desktop upload fails, successful links reach the draft and the upload window stays open for a retry.
- Microsoft Store builds skip GitHub update checks even when Settings opens immediately after launch.
- Skin exports use a single `.dggr-skin.json` extension on Android and suggest usable filenames for skins named after Windows devices.
- Extra chat windows keep their own chat settings across reconnects.
- Desktop reserves room for the main window, restores small windows at their saved size, and saves view preferences immediately.
- Android can upload pasted images and videos with names containing spaces or parentheses.
- Editing a built-in skin in an extra window keeps the copy active there and preserves the main window’s skin choice.
- Kick chat recovers when it is turned off or restarted while a subscription is being created or removed.
- YouTube chat clears the previous send target and moderation names when a stream ends or changes.
- The Android self-test verifies one layer per Back press and reports when the chat WebView is unavailable.

## [3.6.0] - 2026-12-05

### Summary

- Desktop: Read, send and moderate Kick and YouTube chats from Power user settings using your own keys.
- Paste images and videos to upload them. Desktop also supports drag and drop.
- Android: Your draft comes back if Android closes DGGr in the background.
- Android: DGGr recovers when Android reclaims the chat page, reconnects when networks change and closes one layer at a time on Back.
- Bug fixes

### Added

- Desktop: drag and drop images and videos onto the chat or the message box to upload them, like pasting (same setting, now called **Upload pasted and dropped images and videos**). While you drag, DGGr shows which site they go to.
- **Upload pasted images and videos** in Android Settings, or **Upload pasted and dropped images and videos** in desktop Settings and File › Upload Pasted and Dropped Images and Videos (off by default). Paste an image or video into the message box and DGGr uploads it to your upload site and puts the link in your message. You still send it yourself. On desktop the upload runs in the background; its window only opens if the site needs you. On Android this works with kappalol.com and Litterbox, up to 25 MB per file, including images from the keyboard (Gboard's clipboard, GIFs and stickers) on Android 12 and newer.
- Desktop: a **Power user** option in Settings (off by default) that adds Kick and YouTube chat next to destiny.gg chat, using your own Kick and Google keys. DGGr saves your choices and keys (encrypted on your computer), shows which chat each line came from, and adds View › Chat Sources.
- Privacy policy: describes the power-user keys and choices DGGr stores on your computer.
- Desktop, power users: read a YouTube live chat next to destiny.gg chat with your own YouTube Data API key. Pick the stream and how often to check (which decides how long your daily quota lasts); Settings and the chat say when the stream isn't live, the key is refused or the quota is used up.
- Privacy policy: lists Google (`www.googleapis.com`) for power users who connect YouTube.
- Desktop, power users: read a Kick chat next to destiny.gg chat with your own Kick app. Kick delivers chat through a tunnel you run (ngrok or Cloudflare Tunnel) to DGGr on your computer; DGGr only accepts messages Kick signed. The guide in Settings walks through the setup.
- Privacy policy: lists Kick (`id.kick.com`, `api.kick.com`) for power users who connect Kick.
- Desktop, power users: send messages to Kick and YouTube chat. Sign in with your own Kick app or Google project in your browser, turn on "Send messages here", and pick where a message goes with the icon in the message box, Ctrl+. (next chat) or Ctrl+Shift+. (all chats at once). Commands and whispers go to destiny.gg (except Kick's and YouTube's moderation commands).
- Desktop, power users: a Kick or Google sign-in waiting for your browser can be stopped with Cancel sign-in.
- Desktop, power users: a message sent to all chats at once shows as one line with DGGr's icon, instead of one line per chat.
- Desktop, power users: the shortcuts for choosing where to send can be changed or turned off in Settings › Power user › Shortcuts.
- Desktop, power users: "My channel" (Kick) and "My stream" (YouTube) read your own chat after you sign in, without typing it; for YouTube, DGGr finds your live stream and checks every 5 minutes while you're not live.
- Desktop, power users: moderate Kick chat from DGGr with /ban, /timeout and /unban while sending to Kick (you need to be a moderator there, and to tick the ban permission in your Kick app and sign in to Kick again).
- Privacy policy: says that Kick moderation commands you give are sent to Kick.
- Desktop, power users: **Start ngrok with DGGr** (Settings › Power user › Kick) runs your ngrok while Kick chat is on, including after a restart, shows its address with a Copy button, and stops it when you turn Kick chat off or quit. If DGGr was closed unexpectedly, it stops the ngrok it left running the next time it starts, so the tunnel comes back without an “already running” error.
- Desktop, power users: Kick emotes in Kick messages show as Kick's own images instead of their names.
- Privacy policy: lists `files.kick.com`, where Kick's emote images load from.
- Desktop, power users: moderate YouTube chat from DGGr with /ban, /timeout (in seconds, up to 24 hours) and /unban while sending to YouTube. DGGr can act on people who wrote in that chat while it was reading, and lift the bans it made.
- Privacy policy: says that YouTube moderation commands you give are sent to Google.
- Desktop, power users: when Kick or YouTube chat is on but can't start yet (no keys, channel or stream), Settings says what's missing right away, including just after DGGr starts.
- Desktop, power users: Settings › Power user has a step-by-step guide for creating your Kick and YouTube keys, with buttons that open the right pages, a Copy button for Kick's redirect URL, and which data type to pick when Google asks (Public data for the API key, User data for the sign-in), and how to add yourself as a test user so Google doesn't block the sign-in. Each guide starts with a reminder to keep your keys somewhere safe.
- Android: the message you were writing is still there if Android closed DGGr while you were in another app.
- Privacy policy: says that, on Android, an unsent message is kept on the phone while you're away from the app.

### Changed

- Privacy policy: lists the permissions the Android app asks for and why.
- Desktop: choosing Google, Kick or X in the login window now offers right away to sign in in your normal browser, as Twitch already did, since they refuse sign-in inside apps.
- Desktop: the app no longer tells websites it is Google Chrome (the `Sec-CH-UA` header).

### Fixed

- Desktop: pasting or dropping files in quick succession keeps each upload batch separate and puts its links in the chat window that started it.
- Chat drafts keep uploaded links when autocomplete was open or a previous message was recalled.
- Desktop: maximized chat windows stay in the tray at sign-in and reopen maximized.
- Android: Back dismisses a preview or card before closing the sheet beneath it.
- Android: reopening the app after a long time no longer crashes it or shows a broken page when Android had reclaimed the web view's memory. DGGr rebuilds the page and reconnects.
- Android: with "Stay connected in the background", a connection that died silently while the phone slept is replaced as soon as you open the app, instead of the chat looking connected but frozen for up to a minute.
- Android: switching networks (Wi-Fi to mobile data, or back after a drop) reconnects at once, instead of the chat looking connected but frozen until the old connection timed out.
- Android: switching away from the app and back no longer fills the chat with "Disconnected." / "Connecting …" / "Connected as …" lines. A reconnect that fails is still shown.
- Android: the login session survives the page being rebuilt, and refusing notifications no longer brings the permission dialog back on every start (it's asked when you turn on "Stay connected" or a notification).
- Android: reopening the app after Android had closed it in the background no longer jumps back into the whisper from the notification that first opened it.
- Android: coming back to the app checks GitHub for updates at most every 10 minutes, so frequent app switching can't use up GitHub's limit on mobile networks.
- Windows: at display scales like 125 %, chat windows no longer come back a few pixels wider after every restart.

## [3.5.0] - 2026-11-30

### Summary

- DGGr is coming to the Microsoft Store, and now has a privacy policy.
- Opening a mention notification takes you to that message.
- Android: steadier background connection, and reopening the app shows the latest messages.
- Bug fixes

### Added

- Microsoft Store package (`npm run dist:store`). The Store copy is updated by the Store, so it skips the GitHub update notices. Start at Login is set in Windows Settings > Apps > Startup.
- Privacy policy (`PRIVACY.md`): what DGGr stores, what it sends and to whom, and your rights under GDPR.
- Opening a mention notification scrolls to that message and briefly outlines it (desktop and Android).
- Mentions that arrive while the connection is down notify when it comes back (they come in with the chat history).

### Fixed

- Font size: Small is now smaller than Normal. Normal is the default size, the same as Auto.
- Android: chat no longer retries over and over while the phone has no network. It reconnects as soon as the network is back.
- Android: coming back after a while away shows the latest messages, and the chat no longer piles up messages in the background when you had scrolled up.
- Android: a permission dialog or the recents screen no longer drops and reopens the chat connection.
- Android: a new notification no longer replaces an older one after Android restarted the app.

## [3.4.0] - 2026-11-29

### Summary

- Open several chat windows at once, each with its own connection, settings and skin (desktop).
- Four CRT skins that make the chat look like an old green or amber monitor.
- Bug fixes

### Added

- **Several chat windows** (desktop): File › New Window (Ctrl+Shift+N), the tray menu, the Windows taskbar jump list or starting DGGr again opens another window. Each window has its own connection, tabs, scroll position, chat settings and skin. The main window keeps the saved settings and skin; an extra window starts with a copy and forgets its changes when closed. The windows that were open come back on the next start, where they were.
- **CRT Monitor** and **Orange CRT** skins: the chat as an old green or amber monitor, with scanlines, glowing text, a faint flicker, a rolling refresh band and a dark tube edge. Names keep the Matrix colours.
- **CRT Monitor - Real** and **Orange CRT - Real** skins: the same screens as a real monochrome monitor would show them, with names in one colour (told apart by brightness and effect) and emotes tinted in the screen colour.
- Skins: a new **CRT screen** background type with a strength slider, and **Tint emotes** (Text and motion) to draw emotes and flair icons in shades of one colour. The flicker and rolling band stop when the system asks for reduced motion.

### Fixed

- Chat keeps your place in scrollback when you reconnect or switch tabs, and trims old messages when you catch up.
- Autocomplete works on later lines of messages and when completing a word in the middle of a draft.
- Editing chat settings after a failed profile read retries the sync. Reopening a link preview after a connection error retries it as well.
- Switching skins uses the selected skin’s custom emote artwork and dimensions. Delete confirmation applies to the selected skin, and a failed deletion leaves the skin available to try again.
- Android keeps deleted drafts and settings sync markers from reappearing after an interrupted WebView shutdown.
- On desktop, invalid saved window settings no longer prevent DGGr from opening.
- The update notice closes when a release check finds a different version.
- Quoted stream titles and display names with spaces work with `/host`.
- Mute countdowns show the remaining time after reconnecting or resuming the app.
- Setting CRT strength to zero removes the screen effects. Skin name animations pause when reduced motion is enabled.
- Desktop chat reconnects when a network interruption leaves the socket silently stalled, and clock adjustments no longer affect retry timing.
- Reconnecting retries failed emote and flair stylesheets while keeping the last working styles.
- Browsing sent messages keeps the oldest entry visible and updates the character counter. Pending message echoes are cleared when their lines leave scrollback.
- Rapid skin switches keep the latest selection. The editor saves only committed colour and slider changes, and discards image picks from a previous skin or editor session.
- Reopening the Litterbox upload window applies the latest file expiry setting.

## [3.3.2] - 2026-11-29

### Summary

- Try twelve new skins in Settings, with light and dark palettes for six ChatGPT-inspired accent colours.

### Added

- Twelve ChatGPT-inspired skins with light and dark options for blue, green, yellow, pink, orange and purple.

## [3.3.1] - 2026-11-29

### Summary

- Fixed in-app updates for Linux tar installations. If you use the 3.3.0 tar archive, download and extract 3.3.1 once.

### Fixed

- Updates from extracted Linux tar archives now recognize the installed application and restart with the new version. If you installed the 3.3.0 tar archive, download and extract the new archive once to get this fix.

## [3.3.0] - 2026-11-29

### Summary

- Install updates directly from the release notice or Settings on desktop and Android.
- Reopening DGGr or visiting Settings checks for updates. Each release gets one notification.
- Use a GIF, animated PNG or animated WebP as your skin background.
- Try the new Paper Mint, Blue Hour and Plum Ink skins.
- Import older skins and export them in the latest format with your customizations preserved.

### Added

- **Update** in the new-release notice and Settings downloads the matching GitHub release and starts the update on desktop and Android.
- Three built-in skins inspired by ChatGPT’s light and dark themes and accent colours: Paper Mint, Blue Hour and Plum Ink.
- The background picker now keeps animated WebP and animated PNG files moving, alongside GIFs.

### Changed

- Older skins open with defaults for newer features. Exporting a skin writes the current file format, including when you have just imported an older export.
- DGGr checks for updates when you reopen the chat window, return to the Android app, or open Settings. Each release gets one pop-up across all of these checks. Its download link stays in Settings.

## [3.2.1] - 2026-11-29

### Summary

- Bug fixes

### Fixed

- Custom highlights survive quitting right after saving. Profile settings keep the latest edit when several saves overlap.
- Android clears the connection indicator when chat disconnects in the background and cancels connection attempts that are still being prepared.
- DGGr retries failed official emote loads on reconnect, even when a skin has emotes of its own.
- New skins appear in the picker and can become active once their files have been saved.
- The desktop window stays in the tray when closed shortly after startup.

## [3.2.0] - 2026-11-29

### Summary

- DGGr tells you when a new version is available.
- On Android, tap a supported chat link to preview it, then tap again to open it.

### Added

- **New-version notices:** DGGr checks GitHub for a newer release shortly after start and every 6 hours.
  - When it finds one, a pop-up says what's new, with a button to the release page. It shows once per release.
  - Until you update, the top of Settings shows the same notice and link.
  - Works on desktop and Android; it asks GitHub's public API, without your destiny.gg login.

### Changed

- **Android:** tap a supported chat link to preview it, then tap it again to open it in your browser.

## [3.1.2] - 2026-11-29

### Added

- **More built-in skins:**
  - **Orange, Blue, Red and Pink Matrix.** Name colours that would blend into a skin's hue are swapped for ones that stand out.
  - **Kasane Teto:** her colours, with her official Synthesizer V2 illustration behind the chat. The illustration is loaded from kasaneteto.jp while the skin is in use, never copied into the app.
- **Show emotes as text:** a new option in Settings, next to Disable animations. It shows each emote as its name instead of the picture, and is DGGr-only (not synced to destiny.gg). A skin can turn it on or off when you pick it; you can still flip it afterwards.
- **Skins in the user list:** names there now get the skin's colours and effects too.
- **Kasane Teto:** the emote button shows a smiley with her drills, and the users button shows Teto in front of Miku.
- **Names:**
  - one style per subscriber tier and for moderators;
  - a slow colour pulse;
  - a glow around the letters.

### Changed

- **Matrix:** names without a subscription are now the darker green, and tier 1 the bright green.

### Fixed

- **Skins:** a tagged tier 5 sub lost the rainbow (and a tagged moderator their pulse). Tagged and own-name colours now leave tier and moderator effects alone.

## [3.1.1] - 2026-11-29

### Fixed

- **Android:** the pinned message's name no longer overlaps the "PINNED" label.
- **Android:** no mention or whisper notifications while the chat is open. The app now asks Android whether it's on screen, instead of the page's focus, which the WebView often reports as lost while you're looking at it.

## [3.1.0] - 2026-11-29

### Added

- **Skins**, on desktop and Android. **Settings › Skin** picks one; **Customize skins…** (desktop: also **View › Skins…**) opens the editor. A skin can change:
  - colours: chat, menus and bars, accent and links, highlights, status lines, NSFW/NSFL underlines;
  - the background: an image, a texture or digital rain;
  - names: yours, tagged people's, each subscriber tier's, moderators', everyone's, or chosen people's, each with a colour, an effect (rainbow, glow, pulse, slow colour pulse, shimmer, gradient) and an optional glow around the letters;
  - toolbar and menu icons;
  - font, text size, corners, and message and menu animations;
  - skin emotes: everyone using DGGr with a skin that has the emote sees it.
- **Built-in skins:**
  - **Default**: the usual look, plus a **DGGr** emote (the app icon).
  - **Matrix**: green on black, monospace, digital rain.
- Built-in skins don't change: editing one makes your own copy. Your skins are saved on the device, and **Export**/**Import** moves them between devices and platforms as a `.dggr-skin.json` file. See [docs/SKINS.md](docs/SKINS.md).

### Fixed

- **Android:** on some Android 15 phones (AGM G3) the navigation bar covered DGGr's bottom toolbar. The app now also takes the navigation bar's size from the system directly.
- **Skins:** the rainbow and shimmer name effects now move. Before, the colour override that beats destiny.gg's flair styles also froze the animation.

## [3.0.1] - 2026-11-29

### Fixed

- Android: tapping a mention or whisper notification after Android had closed the app now opens that conversation. Before, the app started without it.

### Changed

- README rewritten for desktop and Android: downloads per platform, features by platform, and the login methods (QR code from the desktop included).
- CI: GitHub Actions updated to their Node 24 versions (checkout v7, setup-node v7, upload-artifact v7, download-artifact v8, setup-java v6).

## [3.0.0] - 2026-11-29

### Added

- `npm run android:selftest`: end-to-end checks of the Android app in an emulator (guest only), including a screen off/on stress test.
- **Log in on your phone with a QR code.** On the computer, **File › Log In on Your Phone…** (or Settings › Account) shows your login as a QR code. In the Android app, **Log in › Scan from desktop** scans it with Google's scanner (no camera permission needed). It gives the phone the full login, whisper list included.
  - The code is a credential: it's shown only on request, hides after 60 seconds or when the window loses focus, is kept out of screen captures, and expires after 2 minutes.
  - destiny.gg can't revoke a website login, so treat it like a password.
  - New dependencies: `qrcode-generator` (desktop) and Google's `play-services-code-scanner` (Android).

- **Notifications only from people you've tagged:** two new options under the mention and whisper notification settings, "…only from people I've tagged" (see `/tag`), on desktop and Android. Off by default.

- The release workflow also builds the Android APK (`DGGr-X.Y.Z-android.apk`), signed with the DGGr release key so updates install over each other, and attaches it to the draft release. `npm run android:release` builds the same signed APK locally.

### Fixed

- Android: settings changed just before the app was closed or killed could be lost, because the WebView saves them lazily. They're now also written to native storage at once and restored on start.
- Android: the saved destiny.gg login (cookies, login key) is excluded from Android's cloud backup and device transfer. Settings are still backed up; log in again on a new phone (e.g. Scan from desktop).
- Android: the app crashed when the screen turned off and back on quickly (or you left and came back right away) with "Stay connected in the background" on. The background service is now stopped safely.
- Android: coming back to the app reconnects right away if the connection dropped while the phone was asleep.
- With a login key, the whisper list explains why it's empty: it needs a website login (session cookies). Whispers you receive still open, and `/w` still works.

## [2.6.0] - 2026-11-29

### Added

- **Litterbox expiry setting:** choose how long Litterbox keeps uploads (1 hour, 12 hours, 1 day or 3 days; 1 hour by default, the site's own default). It's in Settings (shown when Litterbox is the upload site) and **File › Litterbox Keeps Files For**. The desktop upload window selects it on Litterbox's page, and the Android app sends it with the upload.

- **Android prototype** (`npm run android:apk`, [docs/ANDROID.md](docs/ANDROID.md)). The same chat client runs in a Capacitor WebView with a native plugin for the websocket, HTTP and login. It has a phone layout (bottom-sheet menus, 44px touch targets, edge-to-edge insets, the input staying above the keyboard), a login sheet for a login key or session cookies, and the back gesture closes sheets first. The upload button opens the system file picker, uploads to kappalol.com or Litterbox and pastes the link; Imgur opens in the browser. When you leave the app it disconnects and doesn't reconnect or log in until you come back, unless you turn on **Settings › Stay connected in the background**, which keeps it connected through a foreground service with a notification. Mention and whisper notifications are off by default and can only be turned on together with "Stay connected in the background"; tapping one opens the app there. In-app sign-in comes later.

### Changed

- NSFW links are underlined in red and NSFL links in yellow, the same colours the official client uses. They were the other way round.
- On touch devices the app no longer focuses text fields by itself (menu search boxes, the chat input after a tap), so the on-screen keyboard only opens when you tap a field. Desktop is unchanged.

## [2.5.0] - 2026-11-29

### Added

- **Upload button** (right of the emotes and whispers buttons, also **File › Upload a File…**, `Ctrl+Shift+U`). It opens a file host in an app window: kappalol.com by default, or Imgur or Litterbox (Settings › App, or **File › Upload Site**). When the upload finishes, the app takes the link from the site's response, adds it to the message you're writing and closes the window. The upload window has its own session, so the sites never see your destiny.gg login.

### Fixed

- Preferences you change (upload site, notifications, tray, start at login) are written to disk right away. Chat settings and the upload sites' own data are flushed when the app quits or Windows logs off, so they survive any exit, not only a normal quit.

## [2.4.0] - 2026-11-29

### Changed

- **New app icon:** a teal-haired character with a pink "D" hair clip, used for the window, tray, notifications and installers. `npm run icon` now builds `build/icon.png` from the artwork in `build/icon-source.png`.

## [2.3.0] - 2026-11-28

### Added

- Where to send feature requests and bug reports: DM **rod_rod** in destiny.gg chat. **Help › Feature Requests & Bug Reports** opens that whisper (guests see the note instead), and the About box, `/help` and the README say so too.

### Changed

- **Renamed to DGGr**, with a new app ID (`dggr.desktop.app`) and profile folder (`DGGr`). Nothing carries over from DGG Chat: uninstall it, then log in again in DGGr. Installer files are now named `DGGr-…`.
- The login prompt, menus and docs now say that Google and Kick, like Twitch, refuse sign-in inside apps, and to use **Log in with session cookies** for them.

### Removed

- **Log in with browser.** It was the same as **Log in with session cookies**, which opens the destiny.gg login page in your browser from its first step. The Twitch prompt in the login window now offers the session-cookie dialog.

## [2.2.0] - 2026-11-28

### Added

- **Log in with a login key:** paste a destiny.gg login key (Profile › Developer). The app checks it with the chat server before saving it. Chat and whispers work; settings sync and the whisper inbox still need a normal login. Available from the File menu, the login prompt and Settings.
- License (`LICENSE.md`), following destiny.gg's own: code under CC BY-SA 3.0, design under CC BY-NC-ND 3.0, with attribution for the parts adapted from destinygg/chat-gui.
- GitHub setup: issue templates, security policy, Dependabot, and a release workflow that turns a pushed `v*` tag into a draft GitHub Release with the installers and changelog notes.

### Fixed

- **Stay logged in across restarts.** With a login key saved, chat gets only the key; before, a leftover or temporary website session could take priority and log you in as a guest. Each login method now replaces the other's saved credentials (in-app login, browser cookies, login key).
- Pasted session cookies are checked in a throwaway session first, so values destiny.gg rejects are never saved.
- If a saved login stops working (key deleted, session expired), the chat says so once and opens the login prompt instead of silently connecting as a guest.

## [2.1.0] - 2026-11-28

### Added

- Runs as a background app: closing the window keeps the chat connected in the system tray (tray menu: open, notification options, keep running, start at login, quit). The first close shows a one-time hint.
- Desktop notifications for mentions/highlights and whispers whenever the app is in the background (minimised, in the tray, or behind other windows). Clicking one brings the app back; whisper notifications open that conversation. The tray icon shows a dot and a count tooltip for unseen notifications.
- Optional start at login (Windows, macOS, Linux), starting quietly in the tray.
- Settings › **Notifications & background**, also in the File and tray menus. These are app-only preferences, not synced to destiny.gg.
- Portable/unpacked Windows builds create the Start-menu shortcut Windows needs before it shows notifications.

### Changed

- The website's browser-notification toggles (`notificationhighlight`, `notificationwhisper`, `notificationtimeout`) are no longer shown; the app's own notification preferences replace them. Their synced values are left untouched.

### Fixed

- Flairs are retried if `flairs.json` fails to load (the CDN can be slow), and names already on screen get their colours when the flairs arrive.

## [2.0.0] - 2026-11-28

Rewrite: the app is now its own chat client instead of wrapping the website's embedded chat.

### Added

- Direct connection to `wss://chat.destiny.gg/ws` and the destiny.gg API, with the same reconnect/backoff rules as the website.
- Every chat feature of the website: emotes (dgg's own animated CSS), combos, flairs and name colours, links/NSFW marking, Bigscreen links, greentext, mentions, all slash commands (user + moderator), whispers with an inbox, polls, the event bar (subs/gifts/donations with TTS, X posts, Vestaboard, spotlights), pinned messages, user list, user card (profile + rustlesearch history), emote picker and favourites, settings synced with the dgg profile, notifications, autocomplete, input history.
- Emote providers as an extension point for custom emotes.
- **Log in with browser**, for Twitch, which blocks sign-in inside apps. Choosing Twitch in the in-app login offers it automatically.
- Unit tests (vitest) and a live end-to-end self-test.
- Project setup for long-term work: git, Prettier, editor config, docs (`docs/`), agent rules (`AGENTS.md`, `CLAUDE.md`), contribution guide, CI and release workflows, `clean` and WSL Linux build scripts.

### Fixed (during 2.0 bring-up)

- Name colours now use dgg's flair colours: dgg's stylesheets load after the app's.
- Your own messages are no longer tinted; only mentions of you are highlighted.

## [1.0.0] - 2026-11-28

### Added

- First version: a desktop shell around `destiny.gg/embed/chat` with in-app login, cookie login, notifications, always-on-top and packaging for Windows/macOS/Linux.
