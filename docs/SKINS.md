# Skins

A skin changes how DGGr looks: colours, the background behind the chat, how names look, button icons, font, corners, animations, and emotes of its own. It works the same on desktop and Android, and a skin file made on one opens on the other.

**Settings › Skin** picks a skin. **Customize skins…** (desktop: also **View › Skins…**) opens the editor.

## Built-in skins

| Skin                                     | What it is                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default                                  | The app as it always looked, plus the **DGGr** emote (the app icon), which every DGGr user on Default sees.                                                                                                                                                                                                                                                         |
| Orange, Blue, Red and Pink Matrix        | Matrix in another colour. Name colours that would blend into the skin's hue are swapped for ones that stand out (for example cyan tier 2 on Orange, amber tier 2 on Red, a blue-violet tier 3 on Pink, and a white glow for Destiny on Red).                                                                                                                        |
| CRT Monitor and Orange CRT               | An old green (or amber) monitor: monospace, square corners, messages that type in, and the CRT screen background (scanlines, glowing text, faint flicker, a rolling refresh band, dark rounded tube edge). Names as on Matrix and Orange Matrix.                                                                                                                    |
| CRT Monitor - Real and Orange CRT - Real | The same screens as a real monochrome monitor would show them: everything in one hue, emotes and flair icons tinted in the screen colour, and names told apart by brightness and effect (everyone dim, tiers brighter, tier 3 slowly pulsing, tier 4 shimmering, tier 5 pulsing with a glow).                                                                       |
| Kasane Teto                              | Her colours (red, grey, black, brass) on a dark background, a rounded font, and her official Synthesizer V2 illustration (by 坂内若) behind the chat, loaded from kasaneteto.jp.                                                                                                                                                                                    |
| Matrix                                   | Green on black, monospace, square corners, digital rain behind the chat, messages that type in. Names: everyone green, tier 1 darker green, tier 2 orange, tier 3 deep purple slowly shifting, tier 4 green, tier 5 rainbow with a white glow, moderators pulsing white, Destiny pulsing deep red, MrMouton gold with a glow, your own name glowing. No DGGr emote. |

The accent skins take inspiration from ChatGPT’s light and dark appearances. Each of the six colours has a light and dark preset.

| Accent | Light         | Dark         |
| ------ | ------------- | ------------ |
| Blue   | Mist Blue     | Cobalt Night |
| Green  | Sea Glass     | Deep Teal    |
| Yellow | Soft Gold     | Honey Night  |
| Pink   | Rose Paper    | Dusky Rose   |
| Orange | Apricot Cream | Fired Clay   |
| Purple | Lilac Mist    | Violet Dusk  |

The first three accent skins are also available.

- **Paper Mint** pairs a warm paper background with dark ink and jade accents.
- **Blue Hour** uses a navy background and sky-blue accents.
- **Plum Ink** pairs dark plum with lavender.

Built-in skins never change. The first finished edit to one makes a copy ("Matrix copy"), which becomes the skin in use once its file is saved. **Reset to …** in each section puts that section back the way the built-in skin it came from has it.

Dragging a colour or slider control previews the change. Finishing the edit saves it. Leaving the section or closing the editor ends the preview. Switching skins or closing the editor while an image picker is open discards its result.

## What a skin can change

| Section         | Options                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Colours         | Every colour variable of the app stylesheet (`COLORS` in `core/skins/model.ts`): chat, menus and bars, accent and links, highlights, status lines and NSFW/NSFL/spoiler underlines. `#rrggbbaa` for transparency.                                                                                                                                                                                                                                                                                                                                         |
| Background      | None, a still or animated image (cover, fit, tile, centre; strength; blur), a texture (dots, grid, stripes, checks, scanlines; colour, size, strength) digital rain (colour, speed, strength) or a CRT screen (strength; the screen glows in the Accent colour and every text glows in its own colour; the overlay draws over the whole app and never takes clicks).                                                                                                                                                                                      |
| Names and users | Your name, people you tagged, subscriber tiers 1–5, moderators and admins, everyone else (replaces destiny.gg's name colours), and chosen people by nick. Each: a colour, an effect (rainbow, glow, pulse, slow colour pulse, shimmer, two-colour gradient) and an optional glow around the letters. Later wins: everyone < tiers < moderators < tagged < you < chosen people, except that tagged and your own name never replace a tier's or moderator's effect (a tagged tier 5 sub stays rainbow). `test/skin-names.test.ts` checks every combination. |
| Icons           | Toolbar and menu icons, replaced by an image, optionally tinted in the button colour.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Text and motion | Font (app default, system, monospace, serif, rounded), text size (or the chat setting), corners, emotes as images or text when the skin is picked (or leave the user's setting), emotes and flair icons tinted in shades of one colour, new-message animation (fade, slide, type in), menu animation (fade, scale, slide), reduced motion.                                                                                                                                                                                                                |
| Skin emotes     | The skin's own emotes. Anyone using DGGr with a skin that has the emote sees it (every Default user sees DGGr); other chat clients show the word. For now only Default's DGGr emote; adding and changing emotes comes later.                                                                                                                                                                                                                                                                                                                              |

## The skin file

A skin is one JSON file (`<name>.dggr-skin.json`), with images inside it as `data:` URLs. That makes it self-contained and the same on every platform.

```json
{
  "format": "dggr-skin",
  "version": 2,
  "id": "skin-ab12cd34",
  "name": "My skin",
  "author": "",
  "base": "matrix",
  "colors": { "bg": "#000000", "accent": "#00ff41" },
  "background": { "kind": "rain", "rainColor": "#00ff41", "rainSpeed": "normal", "opacity": 28, "...": "…" },
  "names": {
    "everyone": null,
    "groups": {},
    "tagged": null,
    "self": { "color": "#e6ffe9", "color2": null, "effect": "glow" },
    "users": {}
  },
  "icons": { "smile": { "image": "data:image/png;base64,…", "tint": false } },
  "text": { "font": "mono", "size": null, "radius": 0, "emotesAsText": null, "emoteTint": null },
  "motion": { "message": "typein", "menu": "fade", "respectReducedMotion": true },
  "emotes": []
}
```

### Opening older skins

Desktop and Android read every released skin format, both from device storage and through **Import**. They fill in missing options while keeping the choices recorded in the file. For example, a v1 export from DGGr 3.1.0 follows your current “Show emotes as text” setting. A later v1 export that explicitly chose text or images keeps that choice.

The CRT screen background (`"kind": "crt"`) and the emote tint (`"text": { "emoteTint": "#rrggbb" }`) arrived after the first v2 release, so the file version stays 2. Files without `emoteTint` keep their emotes in colour (`null`). An older DGGr that doesn't know them shows no background and untinted emotes.

An export uses the skin’s name followed by `.dggr-skin.json`. Reserved Windows filenames get an underscore prefix, so a skin called `CON` exports as `_CON.dggr-skin.json` on either platform.

Import makes a new copy. Saving or exporting writes the complete current format (v2), even if you export immediately after importing. The original export stays available. Fixed exports under `test/fixtures/skins/` exercise these conversions whenever the format changes.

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

In **Customize skins → Background → Image or animation**, choose a GIF, animated WebP or animated PNG (`.apng` or `.png`). The picker preserves the frames and timing. With **Respect the system’s reduced motion setting** enabled, a system request for reduced motion shows a still frame. The embedded animation can use up to 3 MiB.

Set **CRT screen** strength to zero to turn off the CRT overlay and text glow. When the skin respects the system's reduced motion setting, it keeps animated name styles still in chat, the user list and the editor preview.

The picker removes file-level metadata such as EXIF and comments from animated WebP and PNG backgrounds. GIFs keep their original bytes, which can include comments. The editor resizes static photos and redraws them on a canvas to strip camera and location metadata.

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
- **Deleting a skin:** click **Delete**, then **Delete it?** within four seconds. Switching skins or closing the editor clears the confirmation. If the skin file cannot be removed, the skin stays in the picker and you can retry.
- **Start-up:** a small copy of the last skin's CSS, without images, is kept in `localStorage` (`dggr.skin.cache`). It's applied before the skins load, so the app doesn't flash the default look on start.

## How it applies

`SkinManager` (`src/renderer/ui/skins.ts`):

- writes the generated CSS into `<style id="skin-style">`;
- keeps `#skin-bg` (image/texture layer and the rain canvas, `ui/skin-rain.ts`) behind `#app`;
- gives the emote registry the skin's emotes through a `skin` provider. A chat line only carries the word (for example `DGGr`); each viewer's app draws it, so everyone whose skin has that emote sees the image. That provider is added **before** destiny.gg's, so an emote code destiny.gg uses keeps destiny.gg's emote;
- marks newly arrived messages with `skin-enter` for the new-message animation. Lines that arrive in bulk (history) don't get it.

When two skins use the same custom emote code, new messages draw it with the selected skin's image and dimensions.

Name styles target `.msg-chat > .user` (everyone), `.msg-tagged`, `.msg-own` and `.msg-chat[data-username="<nick>"]`. They use `!important`, because destiny.gg's `flairs.css` loads after the app's sheet.
