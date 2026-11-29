# Contributing

Feature requests and bug reports: DM **rod_rod** in destiny.gg chat (`/w rod_rod <message>`).

## Setup

Requires Node.js 22+ and git.

```sh
npm ci
node node_modules/electron/install.js   # npm 11+ skips install scripts; this downloads Electron
npm start
```

## Workflow

1. **Branch** from `main`: `feat/<topic>`, `fix/<topic>`, `docs/<topic>` or `chore/<topic>`.
2. **Code.** Follow [AGENTS.md](AGENTS.md#hard-rules), which applies to humans too. In particular: no UI frameworks, no HTML from untrusted text, network only via the main process, and settings stay compatible with the website.
3. **Test:**
   - `npm run check`: type-check, formatting, unit tests and build.
   - `npm run selftest`: for changes to anything chat-facing. Add a check for new behaviour.
   - Anything needing a logged-in account: test it yourself in `npm start`.
4. **Changelog:** add a line under _Unreleased_ in [CHANGELOG.md](CHANGELOG.md).
5. **Commit** with [Conventional Commits](https://www.conventionalcommits.org) (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`), e.g. `fix(input): keep text when not connected`.
6. **Merge** into `main` once checks pass. CI (`.github/workflows/ci.yml`) runs `npm run check` on every push and pull request.

Releases: [docs/RELEASING.md](docs/RELEASING.md).

## License of contributions

By contributing, you agree that your code is licensed under CC BY-SA 3.0 and your design work (CSS, images) under CC BY-NC-ND 3.0, as described in [LICENSE.md](LICENSE.md). If you adapt code from [destinygg/chat-gui](https://github.com/destinygg/chat-gui), keep the attribution header at the top of the file and list the file in `LICENSE.md`.

## Project layout

```
src/main/        Electron main process (windows, login, websocket, HTTP proxy)
src/preload/     IPC bridges exposed to pages
src/shared/      types shared by main and renderer (IPC contract)
src/renderer/    the chat client: chat.ts, core/ (pure logic), ui/ (DOM), styles/
test/            unit tests (+ fixtures/)
scripts/         build, self-test, icon, clean, WSL Linux build
build/           packaging resources: icon artwork (icon-source.png) and the generated icon.png
docs/            architecture, protocol, testing, releasing, roadmap
dist-app/        build output (generated, ignored)
dist/            packaged installers (generated, ignored)
```
