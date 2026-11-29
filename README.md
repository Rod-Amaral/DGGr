# DGGr

A standalone desktop client for [destiny.gg](https://www.destiny.gg) chat on Windows, macOS and Linux.

It is **its own chat client**, not a wrapper around the website. It connects directly to the destiny.gg chat server and API with your destiny.gg login and draws everything itself. That makes it the base for features destiny.gg doesn't have: your own emotes, changed emote behaviour, and other chats in the same window (see the [roadmap](docs/ROADMAP.md)).

## Features

Parity with the web chat:

- **Messages:** destiny.gg's animated emotes and combos, flairs and name colours, links with NSFW/NSFL/spoiler marking, Bigscreen links, greentext, `/me` and mentions.
- **Commands:** every user and moderator slash command.
- **Whispers:** tabs and an inbox.
- **Live events:** polls, the event bar (subs, gifts, donations with TTS, X posts, Vestaboard, spotlights), pinned messages.
- **Menus:** user list, user cards with recent messages, emote picker and favourites.
- **Settings:** synced with your destiny.gg profile.
- **Input and notifications:** autocomplete, input history, notifications.

Desktop extras: **upload button** next to the emotes and whispers buttons: it opens femboy.beauty (or Imgur or Litterbox, your choice in Settings) in an app window, and once the upload finishes the link is pasted into your message. The app also **runs in the background in the system tray** (closing the window keeps you connected), **desktop notifications when you're mentioned or whispered** (click to jump back in), optional start at login, always on top, zoom, remembered window, spellcheck, right-click copy/paste.

## Install

Download the build for your OS: Windows installer or portable, Linux AppImage/deb/tar.gz, or macOS dmg (built in CI). Or build it yourself (below).

- Builds are unsigned. Windows SmartScreen: **More info › Run anyway**. macOS: right-click › **Open** (`xattr -cr "/Applications/DGGr.app"` if it says "damaged").

## Logging in

- **Log in:** destiny.gg's own sign-in page in an app window. Works with X, Reddit and Discord.
- **Log in with login key:** paste a destiny.gg login key (Profile › Developer). Chat and whispers work; settings sync needs one of the other logins.
- **Log in with session cookies:** for **Twitch, Google and Kick**, which block sign-in inside apps. Sign in to destiny.gg in your normal browser (the dialog has a button that opens the login page), then paste the two cookies it asks for (`sid`, `rememberme`). You only do this once.

Your login stays in the app's own storage, and **File › Log Out** removes it.

## Android (prototype)

There's an early Android version that reuses the same chat client. Reading chat, chatting with a login key and uploads (femboy.beauty, Litterbox) work; notifications and in-app sign-in are still to come. Build it with `npm run android:apk`; see [docs/ANDROID.md](docs/ANDROID.md).

## Feature requests and bug reports

DM **rod_rod** in destiny.gg chat: `/w rod_rod <message>`, or **Help › Feature Requests & Bug Reports** in the app, which opens that whisper for you. Please include the app version (**Help › About DGGr**).

## Development

```sh
npm ci
node node_modules/electron/install.js
npm start            # build + run
npm run check        # type-check, formatting, unit tests, build
npm run selftest     # live end-to-end test (guest)
```

| Doc                                          |                                                   |
| -------------------------------------------- | ------------------------------------------------- |
| [CONTRIBUTING.md](CONTRIBUTING.md)           | setup, workflow, layout                           |
| [AGENTS.md](AGENTS.md)                       | rules for AI agents (and humans)                  |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | how the app is built, extension points            |
| [docs/PROTOCOL.md](docs/PROTOCOL.md)         | destiny.gg chat protocol, API, emote CSS contract |
| [docs/TESTING.md](docs/TESTING.md)           | unit tests, self-test, Linux via WSL              |
| [docs/RELEASING.md](docs/RELEASING.md)       | versioning, packaging, release checklist          |
| [docs/ROADMAP.md](docs/ROADMAP.md)           | what's next                                       |
| [CHANGELOG.md](CHANGELOG.md)                 | history                                           |

## License

Code: [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). Design (CSS, images): [CC BY-NC-ND 3.0](https://creativecommons.org/licenses/by-nc-nd/3.0/). This is the same licensing as destiny.gg's chat client, which parts of this project are adapted from. See [LICENSE.md](LICENSE.md).

Not affiliated with destiny.gg. destiny.gg's emotes, flairs and styles are loaded from destiny.gg at runtime and aren't part of this repository.
