# Office themes

A theme is a folder with a `theme.json`. Pick one from the **◐** menu in the header. The office rereads these folders every few seconds, so editing a `theme.json` changes the open window with no reload.

Two places are read:

- `mods/office/themes/<id>/` has the themes that ship with the office.
- `<app home>/office-themes/<id>/` (`~/.config/herdr-app/office-themes/<id>/`) is for yours. It survives updates, and a folder there with the same id as a shipped theme replaces it.

The folder name is the theme's id (letters, digits, `-` and `_`).

## Make one

```
mkdir -p ~/.config/herdr-app/office-themes/sunset
cp ~/.config/herdr-app/mods/office/themes/dark/theme.json ~/.config/herdr-app/office-themes/sunset/
```

Edit the copy. `dark/theme.json` lists every key, so start there. Leave out any key you do not want to change; a missing or invalid color falls back to the dark one, so a typo never breaks the office.

```json
{
  "name": "Sunset",
  "light": false,
  "colors": { "floor": "#2a1830", "desk": "#8a4a3a", "ink": "#ffe3d0" },
  "status": { "working": "#ffb454" },
  "assets": []
}
```

## Colors

Colors are `#rrggbb` or `#rrggbbaa`.

| Key | What it paints |
| --- | --- |
| `bg`, `header`, `foot` | window background, the header and rail bar, the strip under the panes |
| `floor`, `lounge`, `loungeEdge` | the office floor, the lounge, the lounge outline |
| `ink`, `soft`, `dim`, `faint` | text from strongest to quietest (`faint` also draws dividers and idle dots) |
| `line`, `chip`, `card`, `input` | outlines, buttons and chips, cards and popups, text boxes |
| `hover`, `pick` | a button under the pointer, a selected or pressed row |
| `seat`, `desk`, `deskFront`, `screen` | a seat, the desk top, the desk front, the monitor |
| `couchBack`, `couch`, `couchSeat`, `couchArm` | the couch |
| `bubble`, `bubbleEdge`, `bubbleInk` | speech bubbles |
| `good`, `bad` | confirm and decline accents |

`status` has `working`, `blocked`, `idle`, `done`, `unsure` and `shell`. These are the hues on status dots, rings and labels.

`light` says the theme is a light one. The office does not use it yet; it is there for tools that sort themes.

## Pictures

By default a theme only recolors the stock art. To replace pictures, put SVGs in the theme's folder and list the ones you replace in `assets`. Names are the stock file names without `.svg`:

- people: `<cast>-<pose>` where the cast is `ada`, `bo`, `cass`, `dev`, `ede`, `fen`, `gus` and the pose is `sit`, `type`, `wave`, `hand` or `doze`
- furniture: `coffee`, `shelf`
- `desk`: the desk top and front, drawn 164 by 34 under the monitor and props (stock `viewBox` `0 0 164 34`), so a theme can change the desk's shape, not just its color
- `monitor`: the monitor body, drawn 86 by 56 behind the screen (`viewBox` `0 0 86 56`). Leave a recess for the screen at x 10, y 8, 66 wide and 36 tall, which is where the live screen goes. Include the stand in the picture, since a themed monitor replaces the stock one (Retro has a CRT, Starship a slim console display).
- `backdrop`: a picture behind each room (each workspace), drawn on a 1600 by 900 canvas and scaled to cover the room, centered and cropped to it. The lounge is not a workspace and keeps its plain color. Add `"scene": { "rugAlpha": 0.5 }` to `theme.json` so the room panels let it show through (1 is solid, the default), and an 8-digit color such as `"lounge": "#181238cc"` makes the lounge see-through too
- `viewscreen`: a wide picture (about 5.5 to 1). In the `grid` and `arc` layouts it is centered over the work area, in a band the office leaves above the rooms. In the `bridge` layout every room gets its own at the front of the room.

`"scene": { "arrange": "bridge" }` lays each room out like a starship bridge, with the viewscreen at the front of the room (the bottom edge) and the crew facing it. From the front back: the viewscreen (a `viewscreen` asset per room), the two front stations with the command chair (the `chair` asset, 68 by 66) in the gap between them, the tactical station behind the chair, and the rest of the stations behind that, in a straight row along the back wall. The row is centered on the room, so an odd number puts one station right behind tactical, and stations that do not fit in one row make a second row in front of it. `"arcDepth"` (0 to 120) says how far forward the ends of the back wall curve.

Each desk in a bridge room has a role, in the order people are listed: `helm` and `ops` at the front, `tactical` behind the chair, then `science`, `engineering` and `comms` along the back row, left to right. A theme can give each its own console: `desk-helm`, `desk-science`, `monitor-tactical` and so on. Any role without its own picture uses the plain `desk` or `monitor`, and list `"desk-*"` and `"monitor-*"` in `assets` to turn the variants on. A `tactical-bank` picture (268 by 96) is drawn behind the tactical desk. Starship uses it for the long curved wood rail with brass trim and paneled wood sides, with one display set into the middle of the rail (the office puts the live status line there).

`"scene": { "props": false }` clears the desk clutter (mugs, plants, the duck), which a bridge does not need.

`"scene": { "flat": ["helm", "ops", "tactical"] }` draws those roles as flat consoles with no monitor. The live status line is set into the desk picture instead, in a one-line display at x 30 to 134 and y 14 to 31 of the 164 by 34 `desk-<role>` picture, so leave a recess there.

## Backdrops and room colors

`backdrop` is how a theme gets a background, one per room, centered in it. Light has a daylight floor with sun coming in through tall windows. Retro terminal has a green phosphor grid with scanlines. Night office is the dark palette with a city skyline and a moon behind it. Starship has its deck and viewscreen. **Dark is the plain one**: no backdrop, just its colors. Use it, or copy `dark/theme.json`, when you do not want a picture behind your rooms.

The stock room panels have dark blue and green tints made for the dark theme. `"scene": { "roomMix": { "to": "#eef2f9", "amount": 0.82 } }` pulls each room's color most of the way toward `to` (keeping a hint of its hue), so Light gets pale rooms and Retro green ones. `rugAlpha` makes the panels see-through so the backdrop shows.

The backdrops are generated by `scripts/make-theme-backdrops.mjs` (Light, Retro, Night) and `scripts/make-starship-art.mjs`. Retro's people, in thick old-school glasses and wild hair (an afro for Bo, mad-scientist tufts for Dev, frizzy perms for the rest), come from `scripts/make-retro-art.mjs`.


`"arrange": "arc"` is the simpler cousin: each row of desks bows toward the front, the ends swung back by `arcDepth` (default 26), with the chair behind the middle desk of a one-row room. The default, `"grid"`, keeps straight rows.

`*` matches any run of letters, digits and `-`, so `["coffee", "shelf", "*-sit", "*-doze"]` replaces the furniture and two poses of every person. Anything you do not list comes from the stock set, so a theme can start as colors alone and gain pictures later. Keep the stock `viewBox` (people `0 0 80 96`, `shelf` `0 0 58 96`, `coffee` `0 0 58 70`) so a picture lands where the stock one did.

The Starship theme's people and starfield are generated from the stock ones by `scripts/make-starship-art.mjs`, a short script you can copy for your own.

## Match Herdr

The **Match Herdr** entry is not a folder. It maps Herdr's own theme colors onto these keys, so the office follows light and dark in the app.

## Back wall and room names

`"scene": { "aft": true }` draws a bridge's back wall: one long panel across the room behind the back row, in the colors `aft` (the panel), `aftTrim` (its top edge) and `aftGlow` (a thin light strip along it). It is straight behind the stations, and both ends curve forward the same way, so it looks the same on both sides whatever the number of stations.

`"labels": { "lounge": "Ready Room" }` renames the lounge in a theme (Starship's is the Ready Room, Cyberpunk's the Noodle Bar). It is plain text, up to 20 characters.

`"scene": { "serves": "noodles" }` makes the lounge's machine a noodle bar: anyone who would have a coffee in the lounge eats a bowl of ramen instead, lifting noodles with chopsticks. Cyberpunk's Noodle Bar does this. `"serves": "cocoa"` hands out hot cocoa with marshmallows instead, as at the Holiday theme's North Pole. Leave it out for coffee.

`"swatch": ["#120826", "#ff2e93", "#00e5ff", "#fcee09"]` sets the four colour chips shown next to the theme in the **◐** menu. Use it when the theme's look comes mostly from its pictures, so the menu shows the colours people actually see. Without it, the menu shows the floor, desk, text and "needs you" colours.

The Cyberpunk theme (`cyberpunk/`) is a rainy neon city under a banded sun, with dark consoles edged in neon, angular floating displays, a noodle-bar vending machine, a lit rack, and people in a neon visor and glowing collar. `scripts/make-cyberpunk-art.mjs` generates its pictures.

The Holiday theme (`holiday/`) is a snowy night over pine-covered hills and a little village, with wooden desks under a garland of lights, a hot cocoa urn, a decorated tree with presents in the bookshelf's place, and the people in striped scarves: Santa hats for Bo and Dev, antlers and a red nose for Cass, holly for Ede, candy-cane ears for Fen, a star on Gus's antenna and a red bow for Ada. `scripts/make-holiday-art.mjs` generates its pictures.
