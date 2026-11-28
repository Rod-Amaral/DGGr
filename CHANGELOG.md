# Changelog

All notable changes to this project. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [SemVer](https://semver.org).

## [Unreleased]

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
