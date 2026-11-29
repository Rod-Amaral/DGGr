# Skins

A skin changes how DGGr looks: colours, the background behind the chat, how names look, button icons, font, corners, animations, and emotes of its own. It works the same on desktop and Android, and a skin file made on one opens on the other.

**Settings › Skin** picks a skin. **Customize skins…** (desktop: also **View › Skins…**) opens the editor.

## Built-in skins

| Skin                              | What it is                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default                           | The app as it always looked, plus the **DGGr** emote (the app icon), which every DGGr user on Default sees.                                                                                                                                                                                                                                                         |
| Orange, Blue, Red and Pink Matrix | Matrix in another colour. Name colours that would blend into the skin's hue are swapped for ones that stand out (for example cyan tier 2 on Orange, amber tier 2 on Red, a blue-violet tier 3 on Pink, and a white glow for Destiny on Red).                                                                                                                        |
| Kasane Teto                       | Her colours (red, grey, black, brass) on a dark background, a rounded font, and her official Synthesizer V2 illustration (by 坂内若) behind the chat, loaded from kasaneteto.jp.                                                                                                                                                                                    |
| Matrix                            | Green on black, monospace, square corners, digital rain behind the chat, messages that type in. Names: everyone green, tier 1 darker green, tier 2 orange, tier 3 deep purple slowly shifting, tier 4 green, tier 5 rainbow with a white glow, moderators pulsing white, Destiny pulsing deep red, MrMouton gold with a glow, your own name glowing. No DGGr emote. |

Built-in skins never change. The first finished edit to one makes a copy ("Matrix copy"), which becomes the skin in use once its file is saved. **Reset to …** in each section puts that section back the way the built-in skin it came from has it.

## What a skin can change

| Section         | Options                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Colours         | Every colour variable of the app stylesheet (`COLORS` in `core/skins/model.ts`): chat, menus and bars, accent and links, highlights, status lines and NSFW/NSFL/spoiler underlines. `#rrggbbaa` for transparency.                                                                                                                                                                                                                                                                                                                                         |
| Background      | None, an image (cover, fit, tile, centre; strength; blur), a CSS texture (dots, grid, stripes, checks, scanlines; colour, size, strength) or digital rain (colour, speed, strength).                                                                                                                                                                                                                                                                                                                                                                      |
| Names and users | Your name, people you tagged, subscriber tiers 1–5, moderators and admins, everyone else (replaces destiny.gg's name colours), and chosen people by nick. Each: a colour, an effect (rainbow, glow, pulse, slow colour pulse, shimmer, two-colour gradient) and an optional glow around the letters. Later wins: everyone < tiers < moderators < tagged < you < chosen people, except that tagged and your own name never replace a tier's or moderator's effect (a tagged tier 5 sub stays rainbow). `test/skin-names.test.ts` checks every combination. |
| Icons           | Toolbar and menu icons, replaced by an image, optionally tinted in the button colour.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Text and motion | Font (app default, system, monospace, serif, rounded), text size (or the chat setting), corners, emotes as images or text when the skin is picked (or leave the user's setting), new-message animation (fade, slide, type in), menu animation (fade, scale, slide), reduced motion.                                                                                                                                                                                                                                                                       |
| Skin emotes     | The skin's own emotes. Anyone using DGGr with a skin that has the emote sees it (every Default user sees DGGr); other chat clients show the word. For now only Default's DGGr emote; adding and changing emotes comes later.                                                                                                                                                                                                                                                                                                                              |

## The skin file

A skin is one JSON file (`<name>.dggr-skin.json`), with images inside it as `data:` URLs. That makes it self-contained and the same on every platform.

```json
{
  "format": "dggr-skin",
  "version": 1,
  "id": "skin-ab12cd34",
  "name": "My skin",
  "author": "",
  "base": "matrix",
  "colors": { "bg": "#000000", "accent": "#00ff41" },
  "background": { "kind": "rain", "rainColor": "#00ff41", "rainSpeed": "normal", "opacity": 28, "...": "…" },
  "names": {
    "everyone": null,
    "tagged": null,
    "self": { "color": "#e6ffe9", "color2": null, "effect": "glow" },
    "users": {}
  },
  "icons": { "smile": { "image": "data:image/png;base64,…", "tint": false } },
  "text": { "font": "mono", "size": null, "radius": 0 },
  "motion": { "message": "typein", "menu": "fade", "respectReducedMotion": true },
  "emotes": []
}
```

## Safety

Skin files are shared between people, so a skin is **data, never CSS or HTML** (AGENTS.md rule 2). `parseSkin()` (`src/renderer/core/skins/model.ts`) checks every value of every skin it reads, whether built in, saved or imported:

- **Colours:** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` only.
- **Numbers:** clamped to their range.
- **Choices** (effects, fonts, textures, animations): from fixed lists.
- **Nicks and emote codes:** strict patterns, which also keeps the CSS selectors built from them safe.
- **Images:**
  - only `data:` URLs of PNG, JPEG, WebP or GIF;
  - the file's bytes must match the type it claims;
  - size limits: background 3 MB, icon 128 KB, emote 512 KB.
  - Never a URL, so a skin can't make the app load anything it chooses from the internet (rule 3).
  - The one exception is official artwork named by a fixed key, `asset:<key>` (`ASSET_IMAGES` in `model.ts`). Today that's only `asset:teto-sv2`, the official Kasane Teto SV2 illustration. The app loads it from kasaneteto.jp only while a skin that names it is in use, and the art is never copied into DGGr or into skin files.
- **Names:** no control or bidi characters, length-limited, and only ever used as text.
- **Everything else:** unknown fields are dropped. Import lists what was left out.

`skinCss()` (`core/skins/css.ts`) then builds the stylesheet from those checked values. It goes into a `<style>` element as text. The effects and animations are DGGr's own (rule 6).

Images picked in the editor are redrawn on a canvas before they go into a skin (`ui/skin-images.ts`). This shrinks them and drops their metadata (EXIF/GPS, camera, author), so a shared skin doesn't leak where a photo was taken. GIFs are kept as they are, to stay animated.

## Storage

- **The skin in use:** an app-only preference (`AppPrefs.skin`), saved at once and never synced to destiny.gg (rules 5 and 12).
- **The user's skins:** one file each.
  - Desktop: `<userData>/skins/<id>.json` (`src/main/skin-store.ts`).
  - Android: the app's private `files/skins/` (`DggNativePlugin.skinsList/skinsSave/skinsRemove`).
  - Ids match `^[a-z0-9][a-z0-9-]{0,39}$`; at most 100 skins of up to 8 MB each.
- **Export / import:** the system save and open dialogs.
  - Desktop: Electron's `dialog`.
  - Android: `ACTION_CREATE_DOCUMENT` / `ACTION_OPEN_DOCUMENT`.
  - An imported skin always gets a new id, so it never replaces one you have.
  - New, duplicated, and imported skins join the picker after their file is saved. If saving fails, the current selection stays in use.
- **Start-up:** a small copy of the last skin's CSS, without images, is kept in `localStorage` (`dggr.skin.cache`). It's applied before the skins load, so the app doesn't flash the default look on start.

## How it applies

`SkinManager` (`src/renderer/ui/skins.ts`):

- writes the generated CSS into `<style id="skin-style">`;
- keeps `#skin-bg` (image/texture layer and the rain canvas, `ui/skin-rain.ts`) behind `#app`;
- gives the emote registry the skin's emotes through a `skin` provider. A chat line only carries the word (for example `DGGr`); each viewer's app draws it, so everyone whose skin has that emote sees the image. That provider is added **before** destiny.gg's, so an emote code destiny.gg uses keeps destiny.gg's emote;
- marks newly arrived messages with `skin-enter` for the new-message animation. Lines that arrive in bulk (history) don't get it.

Name styles target `.msg-chat > .user` (everyone), `.msg-tagged`, `.msg-own` and `.msg-chat[data-username="<nick>"]`. They use `!important`, because destiny.gg's `flairs.css` loads after the app's sheet.
