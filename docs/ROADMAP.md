# Roadmap

Planned work, roughly in priority order. Move items to `CHANGELOG.md` when they ship.

## Next

- **Custom emotes.** A local emote provider (e.g. an `emotes/` folder in the user-data directory, or URLs listed in settings). Users can add their own emotes, override dgg ones, or hide them. Builds on `EmoteProvider` (`render: 'image'`, or CSS for animated effects). Needs a small management UI in Settings.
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

- Twitch (error 5025), Google and Kick refuse sign-in inside the app, so use **Log in with session cookies** for them.
- Logged-in flows are only verified manually (see `docs/TESTING.md`).
- Linux: the tray icon needs a desktop with tray support (on GNOME, the AppIndicator extension). Without a tray, closing the window quits the app as usual, and start-at-login opens the window normally.
