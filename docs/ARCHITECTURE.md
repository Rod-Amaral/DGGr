# Architecture

DGG Chat is an Electron app with three parts. The **main process** owns the network and the login, the **renderer** is the chat client itself (vanilla TypeScript, no framework), and a small **preload** bridge connects the two.

```
┌──────────────────────── main process (Node) ────────────────────────┐
│ main.ts        windows, menus, app:// protocol, login/logout, IPC   │
│ dgg-socket.ts  wss://chat.destiny.gg/ws with cookies + Origin       │
│ http-proxy.ts  allowlisted HTTPS for the renderer (+ dgg cookies)    │
│ client-config  scrapes /embed/chat for ws url, CDN, cache key, ...  │
└──────────────▲──────────────────────────────────────────▲───────────┘
               │ IPC (typed in src/shared/ipc.ts)         │
┌──────────────┴─ preload.ts → window.dggDesktop ─────────┴───────────┐
│ renderer (sandboxed, contextIsolation, strict CSP, no Node)         │
│  chat.ts        state machine: server events, commands, users,      │
│                 settings sync, whispers, combos, notifications      │
│  core/          pure logic (unit-tested): protocol, source/backoff, │
│                 api, settings, tokenizer, hashlinks, polls, emotes, │
│                 flairs, time, commands, user                         │
│  ui/            DOM views: messages, chat-window, input,            │
│                 autocomplete, poll, event-bar, pinned, focus,       │
│                 link-preview, interactions, menus/*                  │
└─────────────────────────────────────────────────────────────────────┘
```

## Process boundaries and security

- **Renderer:** `app://chat/index.html` on the default session, with `sandbox: true`, `contextIsolation: true` and no `nodeIntegration`. Its CSP has `connect-src 'none'`, so it can't reach the network itself. Every request goes through `window.dggDesktop`.
- **Main process:** every IPC handler checks that the sender is the chat UI (`fromChatUi`). The HTTP proxy only allows the hosts in `ALLOWED_HOSTS` and only attaches dgg cookies for `*.destiny.gg`.
- **Sessions:** the destiny.gg session lives in the `persist:dgg` partition. Login windows and dgg page windows use it; the chat UI never touches cookies.
- **Navigation:** the chat window never navigates, and links open in the system browser. Login windows may visit OAuth providers only while a login flow is active (`loginFlow`).
- **Untrusted text:** user text is always turned into DOM with `textContent`/`createTextNode`, via `ui/dom.ts › h()`. Message formatting produces tokens (`core/text/tokenize.ts`) that are rendered as nodes, never as HTML strings.

## Data flow of a chat line

1. `dgg-socket.ts` receives `MSG {...}` and forwards `{type:'message', data}` over IPC.
2. `DggSource` parses the frame and emits `DISPATCH` (which updates the user cache) and then the `MSG` handler.
3. `Chat.onMSG` decides combo / own-message echo / new line, then `Chat.addMessage`. That step sets `/me`, mentions, tags, highlight, continuation, ignore and censor state.
4. `ChatWindow.addMessage` calls `message.render(ctx)` (`ui/messages.ts`). It formats text through `formatText` → tokens → DOM, with the classes the dgg stylesheets need (see [PROTOCOL.md](PROTOCOL.md#the-emoteflair-stylesheet-contract)).

## Extension points

### Emote providers (custom emotes)

`core/emotes/registry.ts`:

```ts
interface EmoteProvider {
  readonly id: string;
  load(): Promise<Emote[]>; // called at start and when assets refresh
  stylesheets(): string[]; // CSS needed by css-rendered emotes
}
```

- `chat.emotes.addProvider(provider)`. A provider added later overrides earlier ones for the same prefix.
- `Emote.render`: `'css'` is drawn by a stylesheet keyed on `.emote.<prefix>`, the way dgg does it. `'image'` is drawn from `image.url` with inline size.
- `setDisabled(prefixes)` hides emotes, which then render as plain text.
- Tier/Patreon permissions come from `minimumSubTier`/`patreonOnly`, enforced by `canUse`/`usableBy`, for both rendering and autocomplete.

### Message sources (other chats)

`DggSource` is one implementation of a transport-backed event source. To add another chat (Twitch IRC, Kick, …), the plan is to implement a source that produces the same normalized events: user + text + timestamp + origin. Then add a source/origin field to `ChatMessage` so lines can be labelled and styled. See [ROADMAP.md](ROADMAP.md).

### Settings

Chat settings (`core/settings.ts`) **must keep the website's keys and value types**, because they sync to the destiny.gg profile. For example, select values are stored as strings, and `showremoved` falls back to `1` when unset. Put app-only preferences under different localStorage keys and never upload them.

## Build

`scripts/build.mjs` uses esbuild to produce `dist-app/`: `main.js` (CJS, node), `preload.js` and `cookie-preload.js`, and `renderer/app.js` (IIFE, browser). It also copies `index.html`, `styles/`, `pages/` and the icon. `electron-builder` packages `dist-app/**` + `package.json`.

## Notable decisions

- **Own client instead of the embed (v2):** needed for custom emotes, changed emote behaviour and multi-chat. The embed (v1) couldn't be extended.
- **dgg CSS loaded at runtime, not copied:** the website's design/CSS is CC BY-NC-ND, so redistributing or modifying it isn't allowed. Loading it from their CDN at runtime is fine, and it stays current.
- **Socket in the main process:** it needs to send cookies and Origin exactly like the website. That's not possible from a cross-origin renderer.
- **No React / no UI framework:** the user's explicit requirement. `ui/dom.ts › h()` is the only DOM helper.
- **No ESLint yet:** typescript-eslint doesn't support TypeScript 7. `tsc` strict, with `noUnused*`, plus Prettier cover the basics.
