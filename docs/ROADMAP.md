# Roadmap

Planned work, roughly in priority order. Move items to `CHANGELOG.md` when they ship.

## Next

- **Custom emotes in skins.** Skins already carry emotes (`skin.emotes`, the `skin` emote provider; see [SKINS.md](SKINS.md)), and Default has the DGGr emote. Next: adding your own emotes in the Skin emotes section, and changing or hiding destiny.gg's (the `skin` provider then has to win over destiny.gg's for chosen codes). Waiting for review before it's built.
- **Emote behaviour changes.** Per-emote options: disable an animation, change size, alias, show as text. Stored as app-only settings, never synced to the dgg profile.
- **Android app** (prototype in [ANDROID.md](ANDROID.md)):
  - phase 2: in-app sign-in, notifications with an optional "stay connected" mode, uploads (file picker, "share to DGGr"), long-press message actions, checking a login key before saving it;
  - phase 3: tablet layout, battery options, a signed APK in GitHub Releases, maybe Google Play.
- **Other chats in the same window (Twitch, Kick, …).** New sources that feed normalized messages into `Chat`, plus an origin label/colour per message and per-source connection status. Read-only first; sending later.

## Later

- **ESLint** once typescript-eslint supports TypeScript 7.
- **Auto-update** (electron-updater) once releases are published somewhere.
- **Code signing** for Windows/macOS.

## Known limitations

- Twitch (error 5025), Google, Kick and X refuse sign-in inside the app, so use **Log in with session cookies** for them.
- Logged-in flows are only verified manually (see `docs/TESTING.md`).
- Linux: the tray icon needs a desktop with tray support (on GNOME, the AppIndicator extension). Without a tray, closing the window quits the app as usual, and start-at-login opens the window normally.
