## License

This project follows the same licensing as the destiny.gg chat client it is based on ([destinygg/chat-gui](https://github.com/destinygg/chat-gui)).

### Code

All TypeScript, JavaScript, HTML and build/test scripts in this repository, unless otherwise noted, are licensed under a **Creative Commons Attribution-ShareAlike 3.0 Unported License**.
https://creativecommons.org/licenses/by-sa/3.0/deed.en_US

### Design

The design of this application, including all CSS and images in this repository, unless otherwise noted, is licensed under a **Creative Commons Attribution-NonCommercial-NoDerivs 3.0 Unported License**.
https://creativecommons.org/licenses/by-nc-nd/3.0/deed.en_US

### Attribution

Parts of the code are adapted from [destinygg/chat-gui](https://github.com/destinygg/chat-gui) by [destiny.gg](https://www.destiny.gg), licensed under CC BY-SA 3.0, with modifications. They include:

- the chat protocol handling and commands (`src/renderer/chat.ts`)
- the reconnect backoff (`src/renderer/core/source.ts`)
- settings defaults and profile-sync rules (`src/renderer/core/settings.ts`)
- the command list, error and hint texts (`src/renderer/core/commands.ts`, `src/renderer/core/strings.ts`)
- hash-link conversion and its test vectors (`src/renderer/core/text/hashlink.ts`, `test/core.test.ts`)
- poll parsing (`src/renderer/core/poll-parse.ts`)
- message formatting rules (`src/renderer/core/text/tokenize.ts`)
- autocomplete ranking (`src/renderer/ui/autocomplete.ts`)
- user-list sections (`src/renderer/ui/menus/user-list.ts`)
- last public message time on user cards (`src/renderer/ui/menus/user-info.ts`)
- the Vestaboard character map (`src/renderer/ui/messages.ts`)

Those files say so in a header comment.

### Not covered by this license

- **destiny.gg content.** Emotes, flairs, their stylesheets (`emotes.css`, `flairs.css`), images, profile pictures and any other destiny.gg content are loaded from destiny.gg at runtime. They are **not part of this repository**, and remain the property of destiny.gg and their respective owners under their own terms.
- **Third-party dependencies** (Electron, ws, linkifyjs, dayjs, md5, and others) are distributed under their own licenses.
- **Trademarks.** "destiny.gg", "Destiny" and related names belong to their owners. This project is not affiliated with or endorsed by destiny.gg.
