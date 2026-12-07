# Testing

| Command                    | What it does                                                                                           | When                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `npm run typecheck`        | `tsc` strict, no emit                                                                                  | always                                                                                      |
| `npm run format:check`     | Prettier                                                                                               | always (`npm run format` fixes)                                                             |
| `npm test`                 | vitest unit tests (`test/*.test.ts`)                                                                   | always                                                                                      |
| `npm run check`            | all of the above + build                                                                               | before every commit                                                                         |
| `npm run selftest`         | launches the real app against **live destiny.gg** as a guest and drives it                             | before a release, and after any change to protocol handling, rendering, menus, login or IPC |
| `npm run android:selftest` | installs the debug APK in an **emulator** (starts one if needed) and drives the Android app as a guest | after any change to `src/android/` or `android/`, and before a release                      |

## Unit tests (`test/`)

- `core.test.ts`: protocol parsing, the official `/embed` hash-link test vectors, poll parsing, commands, time/duration parsing, settings-sync rules, emote permissions and provider overrides, flair colours.
- `text.test.ts`: the message tokenizer (emotes, links, NSFW flags, truncation, Amazon tags, hash links, mentions, greentext, censoring, no HTML injection) and autocomplete criteria.
- `transport.test.ts`: `/embed/chat` config scraping (fixture `test/fixtures/embed-chat.html`). Also the websocket transport against a **local** ws server, proving Cookie/Origin/User-Agent are sent, and the renderer source's backoff.

Put pure logic in `src/renderer/core/` so it can be tested here without a DOM.

## Android self-test (`scripts/android-selftest.mjs`)

`npm run android:selftest` builds the debug APK, installs it fresh in an emulator, and drives the app through the WebView's DevTools socket. Only debug builds open that socket.

It checks:

- the guest connection, the phone layout, emotes, and rendering of injected frames (red NSFW links);
- highlights for a simulated user, and back closing sheets;
- the login sheet (opened, never submitted);
- background behaviour: no service by default and reconnecting on return, or the "Stay connected" service;
- notifications and the tagged-only filter;
- a screen off/on stress loop: the crash regression from `ForegroundServiceDidNotStartInTimeException`;
- skins: the built-ins, Matrix with its rain, a skin copy stored by the native side, and the skin in use surviving a restart;
- settings surviving a restart, including durable deletions when the WebView still has stale values.

With `DGG_ANDROID_SHOTS=<folder>`, it saves screenshots of the app's page there. They show only the app's page, not the phone screen, and leave out the digital-rain canvas.

It refuses to run on a real phone, because it uninstalls the app. The exception is a phone set aside for testing, named explicitly with `--serial <serial> --test-device`. Like the desktop self-test, it never sends anything to chat and never logs in.

## End-to-end self-test (`scripts/selftest.cjs`)

`npm run selftest` builds, then starts Electron with `DGG_SELFTEST=1` and a throwaway profile. The main process loads `scripts/selftest.cjs`, which drives the app and prints `PASS`/`FAIL` lines; the exit code is non-zero on failure. Screenshots go to the folder given as the first argument (default: OS temp `dgg-selftest/`).

Catbox and Litterbox checks use local fixtures on desktop and Android. All automated checks, including CI and release verification, must keep requests to these services offline.

What it covers:

- **Live server:** connection, `HISTORY`/`NAMES`, config scraping, emote/flair JSON and CSS actually drawing, the user list.
- **Simulated server frames,** injected locally with `chat.source.dispatchRaw()` while disconnected so live traffic can't interfere: combos, links/mentions, greentext, continuation, mute/censor, broadcast, sub/donation cards and event bar, pin, polls, whispers, errors, death, sub-only, own vs. mentioned highlighting, flair name colours.
- **Commands, input, autocomplete, history,** and all menus and cards (including the rustlesearch history), focus, whisper tabs, links → browser.
- **Longer sessions:** scroll back during message bursts, switch chat tabs, replay reconnect history and catch up once chat goes idle. Complete text in a multiline draft, browse sent messages and recover the draft, and replay delayed echoes after trimming scrollback. Edit settings through a failed profile read, reopen a failed link preview and reuse a Litterbox window after changing its expiry.
- **Skins:**
  - the built-ins and the DGGr emote;
  - the editor from Settings, switching to Matrix;
  - editing a built-in (makes a copy, saved as a file);
  - name effects, icon and background images, textures;
  - export → import round trip, a hostile skin file being cleaned, deleting;
  - switching between imported skins that share a custom emote code, and switching skins during a delete confirmation;
  - rapid skin switches and reopening the editor while an image picker is pending, plus keeping a built-in intact if saving its first edit fails;
  - switching back to Default.
- **Reconnect and isolation:** recovery from an abnormal close, retries for failed emote and flair stylesheets, cookie scope, the proxy allowlist and a renderer without Node.
- **Sign-in:** the provider buttons, _Remember me_, the session-cookie prompts for Twitch, Kick and X, and rejection of invalid cookies. For Google, the test checks that provider selection, a redirect, a pop-up and a subframe all open a fresh destiny.gg login in the stubbed system browser before an embedded Google request is sent.

It never sends anything to destiny.gg except guest reads. Hooks used by the test (`hooks.openExternal`, `hooks.messageBox`) are stubbed, so no browser tabs or dialogs open.

### Restart test

After the full run, `npm run selftest` launches the app twice with one shared profile. The first launch (`DGG_SELFTEST_PHASE=restart-1`) saves a login key and a temporary session cookie, then quits through the normal quit path. The second (`restart-2`) checks that the key survived and the temporary cookie didn't, that the app knows a key is saved, and that an unaccepted key is reported with the login prompt. It also checks the preferences, a chat setting, and a skin of the user's own (its file and the choice to use it).

### Adding a check

Use the helpers in `selftest.cjs`:

- `R(code)` runs code in the renderer, with `c` = the `Chat` instance.
- `sim(frame)` injects a server frame.
- `check(name, ok, info)` records a result.
- `waitFor(fn)`, `lastLines(n)`, `recent(text)` help with waiting and assertions.

Prefer asserting on state or DOM over screenshots.

### Logged-in behaviour

Claude has no destiny.gg account, so logged-in flows are only verified by the user: sending, whispers, settings upload, mod tools. After changes there, ask the user to check (see the checklist in [RELEASING.md](RELEASING.md)).

## Linux (from Windows, via WSL)

`npm run dist:linux:wsl` runs `scripts/linux-in-wsl.sh`. It copies the repo into WSL, then type-checks, runs the tests and the live self-test, and packages. Electron needs `libnss3`, `libnspr4` and `libasound2t64`:

- With sudo: `sudo apt install libnss3 libasound2t64`.
- Without sudo: extract the `.deb`s locally and point `ELECTRON_LIBS` at them:
  ```sh
  mkdir -p ~/.local/electron-libs/debs && cd ~/.local/electron-libs/debs
  apt-get download libnss3 libnspr4 libasound2t64   # pin versions if the apt cache is stale
  for d in *.deb; do dpkg -x "$d" ~/.local/electron-libs/root; done
  ```
  The script uses `~/.local/electron-libs/root/usr/lib/x86_64-linux-gnu` by default.

`SKIP_SELFTEST=1` skips the live test.
