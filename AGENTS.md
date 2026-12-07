# Agent rules: DGGr

Instructions for AI coding agents (Claude Code and others) working in this repository. Humans: see [CONTRIBUTING.md](CONTRIBUTING.md).

## What this project is

A desktop app (Electron) that is its **own destiny.gg chat client**. It talks directly to `wss://chat.destiny.gg/ws` and the destiny.gg API with the user's login. It must not go back to wrapping the website's `/embed/chat`. Upcoming goals, in [docs/ROADMAP.md](docs/ROADMAP.md): custom emotes, changing emote behaviour, and messages from other chats (Twitch, Kick).

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before structural changes. Read [docs/PROTOCOL.md](docs/PROTOCOL.md) before touching anything that talks to destiny.gg. Read [docs/SKINS.md](docs/SKINS.md) before changing skins: a skin is untrusted data and must stay validated data, never CSS or HTML.

## Commands

```sh
npm ci                     # then once: node node_modules/electron/install.js  (npm 11 skips install scripts)
npm run check              # typecheck + prettier check + unit tests + build  (must pass before every commit)
npm run format             # fix formatting
npm test                   # unit tests only
npm run selftest           # live end-to-end test against destiny.gg (guest)
npm start                  # build and run the app
npm run dist:win           # package Windows (on Windows)
npm run dist:store         # Microsoft Store MSIX package (on Windows; docs/RELEASING.md)
npm run dist:linux:wsl     # test + package Linux from Windows via WSL
npm run clean              # remove dist-app/ and intermediate files in dist/
npm run android:apk        # Android prototype: web bundle → cap sync → debug APK (see docs/ANDROID.md)
npm run android:selftest   # Android end-to-end checks in an emulator (guest; starts one if needed)
```

On the maintainer's Windows machine, Node is at `C:\Program Files\nodejs`. In Git Bash, prefix commands with `export PATH="/c/Program Files/nodejs:$PATH";`.

## Hard rules

1. **No UI frameworks.** Vanilla TypeScript and DOM via `src/renderer/ui/dom.ts › h()`. No React/Vue/Svelte/jQuery.
2. **Never turn untrusted text into HTML.** No `innerHTML`, `insertAdjacentHTML` or `outerHTML` with chat, user, API or URL data. Format via tokens (`core/text/tokenize.ts`) and render with `h()`/text nodes. Links must pass `safeHref()`.
3. **Network only through the main process** (on Android, the native `DggNativePlugin`). The renderer has `connect-src 'none'`. New hosts go into `ALLOWED_HOSTS` in `src/main/http-proxy.ts`, with a reason, and into the same list in `DggNativePlugin.java`. A new host also needs a privacy policy update, agreed with the user first (rule 14). Only `*.destiny.gg` gets cookies.
4. **IPC changes touch all three layers together:** `src/shared/ipc.ts` (contract), `src/preload/*.ts` (bridge) and `src/main/main.ts` (handler, which must check the sender with `fromChatUi` or the window it belongs to).
5. **Settings compatibility.** Chat settings keys, types and defaults in `core/settings.ts` must match the official client: they sync to the user's destiny.gg profile. Don't rename keys; store select values as strings. App-only options use separate storage and are never uploaded.
6. **Don't copy destiny.gg's CSS, design or assets into the repo.** Their design/CSS is CC BY-NC-ND. Load `emotes.css`/`flairs.css` from their CDN at runtime, after the app stylesheet, and keep the DOM contract in [docs/PROTOCOL.md](docs/PROTOCOL.md#the-emoteflair-stylesheet-contract). App styles are original.
7. **Parity is checked against the official client.** When implementing or changing a chat behaviour, read the matching code in [destinygg/chat-gui](https://github.com/destinygg/chat-gui) (`assets/chat/js/`) and mirror it. Note any deliberate deviation in a code comment and in `docs/PROTOCOL.md`.
8. **Don't bypass third-party bot or anti-abuse protection.** For example, don't spoof browser fingerprints to get past Twitch's login check. Offer a legitimate alternative, like the system browser.
9. **Secrets:** never log, print, commit or send cookies (`sid`, `rememberme`), tokens or passwords. Never type credentials into login forms for the user; the user enters those themselves.
10. **License and attribution.** Code is CC BY-SA 3.0, design is CC BY-NC-ND 3.0 ([LICENSE.md](LICENSE.md)). When porting logic from destinygg/chat-gui, add the attribution header comment to the file and list it in `LICENSE.md`.
11. **Never send real messages to destiny.gg chat, and never log in to an account.** This applies to tests, automation and manual checks during development, on desktop, Android and the emulator.
    - **Never contact Catbox or Litterbox in automated checks.** This applies to unit tests, desktop and Android self-tests, CI, release checks, and agent diagnostics. Use local fixtures for upload pages, API responses, links and errors. Never open a live page, probe availability, fetch a hosted file or submit an upload to `catbox.moe` or any of its subdomains. A failure is investigated locally.
    - Tests run as a **guest**. They inject server frames locally (`chat.source.dispatchRaw`) and simulate a logged-in user in the page (`chat.setUser(...)`), never on the server.
    - Don't type, submit or reuse the user's credentials: passwords, login keys, `sid`/`rememberme` cookies or QR login codes. That includes ones visible on their screen or phone. Fake values that destiny.gg rejects are fine.
    - Don't send whispers, chat lines, votes or mod actions to the real chat, not even "just a test".
    - Logged-in behaviour is checked by the user. Give them a short manual checklist (see Definition of done).
    - Don't drive the user's own phone or take screenshots of it while they use it (it can show secrets). Automated Android checks run in an emulator (`npm run android:selftest`), or on a phone the user has set aside for testing (`node scripts/android-selftest.mjs --serial <serial> --test-device`). Never on their personal phone.
    - The Samsung Galaxy A15 (`SM_A155F`) is the default designated phone for physical testing. Identify it with `adb devices -l` before selecting its serial. The full Android self-test uninstalls DGGr and clears its app data.
12. **User settings, preferences and skins persist.** Anything the user chooses or changes must still be the same when they close the app and open it again, on desktop and Android. That includes chat settings, app preferences, the skin in use, and the user's own skins and their edits. Saving them durably and restoring them on the next start is required; nothing may "reset on restart".
    - **Chat settings:** `core/settings.ts`, kept in the app's localStorage and synced to the dgg profile.
    - **App-only preferences:** a field in `WindowSettings`/`AppPrefs` in `src/main/main.ts`, saved to `window-settings.json`. On Android: `src/android/prefs.ts`.
    - **Skins:** the skin in use is `AppPrefs.skin`. The user's own skins are files: desktop `<userData>/skins/`, Android the app's private `files/skins/` (`docs/SKINS.md`). Every edit is saved to its file.
    - **Saving:** a change the user makes is written at once (`saveSettingsNow()`, or the skin file), not only on a timer, so closing the app, a crash or Android killing it can't lose it. Validate the value when loading it, and fall back to the default for unknown values, for example the Default skin if the chosen one is gone.
    - **Testing:**
      - Desktop: add the new setting or preference to the restart test in `scripts/selftest.cjs` (`restart-1` changes it, `restart-2` checks it survived).
      - Android: add it to the restart check in `scripts/android-selftest.mjs` (force-stop and relaunch).
13. **Every released skin format stays readable.** Use the same migration and validation for saved skins and imported exports on desktop and Android. Preserve the user's choices and embedded media. Give missing features defaults that keep the old appearance and behaviour. Document any conversion in `docs/SKINS.md`. Save and export using the current format, including immediately after importing an older file.
    - Keep fixed example exports from every released format in `test/fixtures/skins/`, including earlier variants when a release added fields under the same version. When changing the format, keep the old fixtures, add a new example and run every fixture through import → current export → reimport in unit tests. Check the preserved choices, defaults, current version and stable second export.

14. **The privacy policy must stay true.** [PRIVACY.md](PRIVACY.md) is DGGr's published privacy policy, for desktop and Android. The Microsoft Store listing links to it (Store policy 10.5.1), and it names the developer as responsible under GDPR. It must always describe what the app actually does.
    - **A change needs a policy update when it:**
      - contacts a new service or host: a new entry in `ALLOWED_HOSTS` (`src/main/http-proxy.ts` / `DggNativePlugin.java`), a new upload host (`src/shared/uploads.ts`), the WebSocket URL, a window or page that loads another site, or a new embed or preview source;
      - sends a new kind of data to a service already listed, for example message text, usernames, files, settings or device details that it didn't send before;
      - stores new personal data on the device, or keeps it longer than before, for example something that survives logging out;
      - adds analytics, crash reports, telemetry, ads, an account system, a server of our own, or anything that sends data to the developer;
      - needs a new device permission or capability: camera, microphone, location, contacts, files, or a new Android permission;
      - removes or changes a feature the policy describes, such as the update check, an upload host or a preview source;
      - changes who is responsible or how to contact them.
    - **When it does, stop first.** Before you edit any file for that change, the code as well as `PRIVACY.md`, tell the user plainly: "This change needs a privacy policy update." Say what data goes or is kept where, and why, and show the exact wording you propose for `PRIVACY.md`. Wait for the user's explicit approval of both the change and the wording. If they decline, don't make the change. Only the user decides what the policy says; never update it on your own initiative.
    - **Once approved:** update `PRIVACY.md` in the same change. Name the domain, bump _Last updated_, and keep every data flow in the "What DGGr sends" table. Remind the user that the Store's policy URL points at `main` on GitHub, so the new text is live only after it's merged and pushed.
    - `test/privacy-policy.test.ts` fails when a host the app can contact isn't named in `PRIVACY.md`. That failure is the signal to stop and ask. Don't make it pass by editing the policy yourself. The test only covers hosts: you're responsible for checking the other cases above.

15. **Check third-party terms when adding or changing an integration.** Before changing how DGGr accesses another service or uses or distributes someone else's software, read the provider's current official terms and any applicable API policies or software licenses. Check what DGGr will actually do on each affected platform. For example, permission to share a link may differ from permission to automate an upload, extract the link from a response, or embed the content. Check requirements such as client identification, registration, rate limits and attribution when relevant.
    - Link the relevant terms in the change summary and explain how the implementation meets them.
    - If the proposed use is restricted, choose a documented alternative or obtain the permission the provider requires. If the terms are unavailable or unclear on a material point, flag that point to the maintainer before implementing the affected behavior.

## Definition of done

- `npm run check` passes.
- New pure logic has unit tests in `test/`.
- Behaviour changes to protocol, rendering, menus, login or IPC: `npm run selftest` passes, with a check added in `scripts/selftest.cjs` for the new behaviour.
- Android changes (`src/android/`, `android/`): `npm run android:selftest` passes, with a check added in `scripts/android-selftest.mjs`.
- New settings, preferences or skin options survive closing and reopening the app (rule 12), checked by the restart self-tests on desktop and Android.
- `CHANGELOG.md` has an entry under _Unreleased_.
- Docs are updated when behaviour, architecture or the protocol understanding changes.
- `PRIVACY.md` still matches what the app stores and sends. Any change to it was approved by the user first (rule 14).
- Logged-in-only behaviour, which can't be tested without the user's account: say so explicitly, and give the user a short manual check.

## Code conventions

- TypeScript strict (`noUnusedLocals/Parameters`, `noImplicitOverride`). Prettier: 120 columns, single quotes, trailing commas.
- `src/renderer/core/` is pure logic with no DOM access, so it can be unit-tested. `src/renderer/ui/` holds the DOM views. `chat.ts` is the coordinator.
- Avoid import cycles. Menus import `Menu` from `ui/menus/base.ts`, never from `menu.ts`.
- Comments explain _why_, especially where the code mirrors a quirk of the official client.
- Keep the dependency list small. Pin exact versions. Explain any new dependency in the commit message.

## Releases

Follow [docs/RELEASING.md](docs/RELEASING.md). **Before preparing any release, review the candidate against the current official terms and licenses of the third-party services and software it uses or distributes (rule 15).** Include existing integrations and unresolved findings from earlier reviews. If you find a violation, warn the maintainer immediately. Identify the affected platform and behavior, link the applicable clause and explain what would resolve it. Pause the release before tagging, pushing, publishing or submitting to a store. Wait for the maintainer’s direction and verify the resolution against the provider’s terms before resuming.

Every release's CHANGELOG section starts with a `### Summary`: 1–5 short, plain lines for people using the app.

- New features: one line each.
- Fixes: a single "Bug fixes" line, unless a fix is major enough to name.

The app shows the summary in its "new version" pop-up and in Settings, so write it for users, not developers.

## Tasks and worktrees

Each new feature request is worked on in its own task folder, with its own git worktree, never in the main checkout.

- **Where:** `.tasks/` at the repository root. It's in `.gitignore` (and `.prettierignore`), so nothing in it is ever committed.
- **One folder per task:** `.tasks/<YYYY-MM-DD>_<HHMM>_<feature-slug>/`, using local time and a short kebab-case name. For example `.tasks/2026-11-29_1530_update-notices/`.
- **Inside:**
  - `repo/`: the git worktree, on the task's branch:

    ```sh
    git worktree add .tasks/2026-11-29_1530_update-notices/repo -b feat/update-notices main
    ```

  - Anything else the task needs: `notes.md` (the request, decisions, what's left), `tmp/`, `screenshots/`, self-test output, downloaded files. Temporary files go here, not in the repository.
- **Working in it:** run everything from `repo/`. That includes `npm ci`, `node node_modules/electron/install.js` the first time, `npm run check` and the self-tests. Each worktree has its own `node_modules/`.
- **Several tasks at once:** each has its own folder and branch, so they don't touch each other. Don't edit one task's worktree from another.
- **Finishing:** when the work is merged (or dropped), remove the worktree and then the task folder:

  ```sh
  git worktree remove .tasks/<task>/repo
  ```

  Delete the branch if it's merged. Keep a task folder only while its work is open.

- **Small fixes and docs** may follow the same layout. Releases (version bump, tag) are done from the main checkout on `main`.

## Git

- Branch from `main`: `feat/…`, `fix/…`, `docs/…`, `chore/…`. Feature branches live in their task's worktree (see above).
- [Conventional Commits](https://www.conventionalcommits.org): `feat(emotes): add local emote provider`.
- Commit only when asked. Never push, tag or publish releases unless asked.
- Don't commit build output (`dist/`, `dist-app/`) or anything with secrets.
