# Roadmap

Planned work, roughly in priority order. Move items to `CHANGELOG.md` when they ship.

## Next

- **Custom emotes in skins.** Skins already carry emotes (`skin.emotes`, the `skin` emote provider; see [SKINS.md](SKINS.md)), and Default has the DGGr emote. Next: adding your own emotes in the Skin emotes section, and changing or hiding destiny.gg's (the `skin` provider then has to win over destiny.gg's for chosen codes). Waiting for review before it's built.
- **Emote behaviour changes.** Per-emote options: disable an animation, change size, alias, show as text. Stored as app-only settings, never synced to the dgg profile.
- **Android app** (prototype in [ANDROID.md](ANDROID.md)):
  - phase 2: notifications with an optional "stay connected" mode, uploads (file picker, "share to DGGr"), long-press message actions, checking a login key before saving it;
  - phase 3: tablet layout, battery options, a signed APK in GitHub Releases, maybe Google Play.
  - not planned: Kick and YouTube chats (power users). Android can't receive Kick's webhooks without a server, and Google's sign-in for a user's own project doesn't fit a phone app well; they stay desktop-only.
- **Other chats in the same window** (desktop only; see ARCHITECTURE.md › Other chats). Release builds support Kick. YouTube live chat requires an explicitly enabled desktop source build. Official APIs only, with the user's own keys; DGGr ships none. Built: reading, sending, "All", the target icon and changeable shortcuts, "My channel" / "My stream", /ban, /timeout and /unban, Kick emotes as images, and the setup guides. Left:
  - YouTube streamList instead of polling, once its plain-HTTP framing is documented;
  - YouTube channel/member emotes as images, if the official API ever gives their image links (today it gives only the `:_name:` code);
  - Twitch.

## Later

- **ESLint** once typescript-eslint supports TypeScript 7.
- **Auto-update** (electron-updater) once releases are published somewhere.
- **Code signing** for Windows/macOS.

## Known limitations

- Twitch rejects in-app sign-in (error 5025). Kick and X may also refuse it. Use **Log in with session cookies** if your provider blocks the login.
- Choosing Google starts a fresh destiny.gg sign-in in your default browser. To finish in DGGr, enter a destiny.gg login key or session cookies, or scan a desktop login QR code on Android.
- Logged-in flows are only verified manually (see `docs/TESTING.md`).
- Linux: the tray icon needs a desktop with tray support (on GNOME, the AppIndicator extension). Without a tray, closing the window quits the app as usual, and start-at-login opens the window normally.
