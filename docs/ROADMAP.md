# Roadmap

Planned work, roughly in priority order. Move items to `CHANGELOG.md` when they ship.

## Next

- **Custom emotes.** A local emote provider (e.g. an `emotes/` folder in the user-data directory, or URLs listed in settings). Users can add their own emotes, override dgg ones, or hide them. Builds on `EmoteProvider` (`render: 'image'`, or CSS for animated effects). Needs a small management UI in Settings.
- **Emote behaviour changes.** Per-emote options: disable an animation, change size, alias, show as text. Stored as app-only settings, never synced to the dgg profile.
- **Other chats in the same window (Twitch, Kick, …).** New sources that feed normalized messages into `Chat`, plus an origin label/colour per message and per-source connection status. Read-only first; sending later.

## Later

- **System-browser login through destiny.gg OAuth** (`/oauth/authorize`). This would replace the cookie copy step. It needs an app registered in the dgg profile's developer settings, and confirmation that the chat server accepts the resulting token.
- **ESLint** once typescript-eslint supports TypeScript 7.
- **Auto-update** (electron-updater) once releases are published somewhere.
- **Code signing** for Windows/macOS.

## Known limitations

- Twitch refuses sign-in inside the app (error 5025), so use **Log in with browser**.
- Logged-in flows are only verified manually (see `docs/TESTING.md`).
- Linux: the tray icon needs a desktop with tray support (on GNOME, the AppIndicator extension). Without a tray, closing the window quits the app as usual, and start-at-login opens the window normally.
