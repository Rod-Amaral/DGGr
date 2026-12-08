# DGGr

A [destiny.gg](https://www.destiny.gg) chat client for **Windows, macOS, Linux and Android**.

DGGr is **its own chat client**, not a wrapper around the website. It connects straight to the destiny.gg chat server and API with your destiny.gg login and draws everything itself. That makes it the base for features destiny.gg doesn't have: your own emotes, changed emote behaviour, and other chats in the same window (see the [roadmap](docs/ROADMAP.md)).

The desktop and Android apps run the same chat client, so they behave the same. Each adds what suits its platform.

## Download

Get the latest version from [**Releases**](https://github.com/Rod-Amaral/DGGr/releases/latest):

| Platform | File                                                                |
| -------- | ------------------------------------------------------------------- |
| Windows  | `DGGr-X.Y.Z-win-x64.exe` (installer) or `-portable.exe`             |
| macOS    | `.pkg`, `.dmg` or `.zip`, for Apple Silicon (arm64) and Intel (x64) |
| Linux    | `.AppImage`, `.deb` or `.tar.gz`                                    |
| Android  | `DGGr-X.Y.Z-android.apk` (Android 7 or newer)                       |

- **Windows:** the builds aren't code-signed, so SmartScreen warns. Choose **More info › Run anyway**.
- **macOS:** open the package in Installer and follow its prompts. Gatekeeper may block an unsigned release.
- **Android:** open the APK and allow installing apps from that source. Every release is signed with the same key, so updates install over the previous version and keep your login and settings.

When a newer release is available, select **Update** in the notification or at the top of **Settings**. DGGr downloads and verifies the package for your installation. Follow any system installer prompts. Portable Windows and standalone Linux installations restart using the updated launcher.

## Features

**Everything the web chat does:**

- **Messages:** destiny.gg's animated emotes and combos, flairs and name colours, links with NSFW (red) / NSFL (yellow) / spoiler marking, Bigscreen links, greentext, `/me` and mentions.
- **Commands:** every user and moderator slash command.
- **Whispers:** conversation tabs and the inbox.
- **Live events:** polls, the event bar (subs, gifts, donations with TTS, X posts, Vestaboard, spotlights), pinned messages.
- **Menus:** user list, user cards with recent messages, emote picker and favourites.
- **Settings:** synced with your destiny.gg profile.

**On top of that, on every platform:**

- **Uploads:** an upload button next to the emotes and whispers buttons. Choose kappalol.com (default) or Litterbox to upload a file and insert its link into your draft. With Litterbox you can set when the file expires. Choosing Imgur opens it in your default browser so you can upload there and copy the link into chat.
- **Report a message:** right-click a public destiny.gg message on desktop or long-press it on Android, then choose **Report to destiny.gg…** to review an email draft. The sender’s card also offers a report for the selected message. With a keyboard, focus the message and press Shift+F10 or the Menu key.
- **Notifications:** for mentions and whispers. You can limit them to people you've tagged (`/tag`).
- **Skins:** change colours, the background (image, texture or digital rain), name colours and effects (yours, tagged people's, anyone's), icons, font and animations. Comes with **Default** and **Matrix**. Make your own, and export/import them between your devices. See [docs/SKINS.md](docs/SKINS.md).

**Desktop:**

- **Kick message actions:** right-click a Kick message or its sender to report it on Kick or mute the sender in DGGr. The K mark and channel name link to the source channel. You can unmute senders in Settings.
- **Runs in the system tray:** closing the window keeps you connected. Optional start at login.
- **Several chat windows:** File › New Window (Ctrl+Shift+N), the tray menu or starting DGGr again opens another chat window with its own settings and skin; the main window keeps the saved ones (desktop).
- **Native notifications:** click one to jump back in.
- **Log in on your phone:** show your login as a QR code and scan it with the Android app.
- **Window extras:** always on top, zoom, a remembered window position, spellcheck, right-click copy/paste.

**Android:**

- **Phone layout:** bottom-sheet menus, large touch targets, and the message box stays above the keyboard.
- **Background:** no background connection by default, to save battery and data. Optionally **stay connected in the background**, with notifications.
- **Uploads:** straight from the phone's file picker.
- **Back gesture:** closes the open menu or conversation first.

## Logging in

| Method                                | Desktop | Android | Notes                                                                                                                                                                                                        |
| ------------------------------------- | :-----: | :-----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Log in**: destiny.gg's sign-in page |    ✔    |    ✔    | On Android, choose **Website › Open sign-in page**. This needs an up-to-date Android System WebView.                                                                                                         |
| **Session cookies**                   |    ✔    |    ✔    | Use this if your provider blocks in-app sign-in, as Twitch, Kick and X may do. Sign in to destiny.gg in your browser, then paste your `sid` and `rememberme` cookies.                                        |
| **Login key**                         |    ✔    |    ✔    | Paste a key from destiny.gg › Profile › Developer. It logs in to chat and whispers; settings sync and the whisper list need one of the other methods.                                                        |
| **Scan from desktop** (QR code)       |         |    ✔    | On the computer, open **File › Log In on Your Phone…**. On the phone, choose **Log in › Scan from desktop**. This transfers your saved desktop login. Treat the code like a password and keep it off stream. |

Choosing Google opens a fresh destiny.gg sign-in page in your default browser. After signing in there, enter a destiny.gg login key or session cookies in DGGr. On Android you can also scan a login QR code from DGGr on your computer.

Your login is kept in the app's own storage. **Log Out** removes it. On Android it's left out of phone backups.

## Feature requests and bug reports

DM **rod_rod** in destiny.gg chat: `/w rod_rod <message>`. On desktop, **Help › Feature Requests & Bug Reports** opens that whisper for you. Please include the installed app version. Open **Settings › About DGGr** on desktop or Android, or **Help › About DGGr** on desktop. The same menu includes the Terms of Service and Privacy Policy. DGGr checks GitHub for published changes at most once a day and shows a notice when either document changes. You can read the latest saved copy offline.

## Development

Requires Node.js 22+. For Android, you also need the Android SDK, for example from Android Studio.

```sh
npm ci
node node_modules/electron/install.js   # npm 11 skips install scripts
npm start                 # build and run the desktop app
npm run check             # type-check, formatting, unit tests, build
npm run selftest          # desktop end-to-end test against live destiny.gg (guest)
npm run android:apk       # Android debug APK
npm run android:selftest  # Android end-to-end test in an emulator (guest)
```

Tests never log in and never send messages to destiny.gg chat. See [AGENTS.md](AGENTS.md), rule 11.

| Doc                                          |                                                   |
| -------------------------------------------- | ------------------------------------------------- |
| [CONTRIBUTING.md](CONTRIBUTING.md)           | setup, workflow, layout                           |
| [AGENTS.md](AGENTS.md)                       | rules for AI agents (and humans)                  |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | how the app is built, extension points            |
| [docs/ANDROID.md](docs/ANDROID.md)           | the Android app: architecture, building, releases |
| [docs/PROTOCOL.md](docs/PROTOCOL.md)         | destiny.gg chat protocol, API, emote CSS contract |
| [docs/SKINS.md](docs/SKINS.md)               | skins: format, safety, storage                    |
| [docs/TESTING.md](docs/TESTING.md)           | unit tests, desktop and Android self-tests, Linux |
| [docs/RELEASING.md](docs/RELEASING.md)       | versioning, packaging, release checklist          |
| [docs/ROADMAP.md](docs/ROADMAP.md)           | what's next                                       |
| [CHANGELOG.md](CHANGELOG.md)                 | history                                           |

### Optional YouTube live chat in a personal desktop build

Official builds include Kick as an optional chat source. To include YouTube live chat in your own desktop build, install the development dependencies above, then run:

```sh
npm run build -- --enable-youtube-chat
npx electron .
```

Open **Settings › Power user** to configure your integration. The option applies only to that build. `npm start` and the official packaging commands rebuild the default app. YouTube video link previews work in both builds. A build that uses the YouTube API is subject to the [YouTube API Services Developer Policies](https://developers.google.com/youtube/terms/developer-policies).

## License

Code: [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). Design (CSS, images): [CC BY-NC-ND 3.0](https://creativecommons.org/licenses/by-nc-nd/3.0/). This is the same licensing as destiny.gg's chat client, which parts of this project are adapted from. See [LICENSE.md](LICENSE.md).

Not affiliated with destiny.gg. destiny.gg's emotes, flairs and styles are loaded from destiny.gg at runtime and aren't part of this repository.
