# Upstream

This mod is a modified copy of the `office` mod from
https://github.com/michaellandi/herdr-office-layout (folder `mods/office`, branch `main`), under the MIT
licence in `LICENSE` (unchanged upstream text).

- **Base commit:** `0307979c680f70fece17df28d5e4fba47c30af0f` (2026-12-09, "Scroll a long agent card; name
  each desk in the desks menu (#33)"). Every file not listed below is byte-identical to that commit apart
  from line endings (LF here).
- **Not copied:** `gpui-kit.d.ts` and `jsconfig.json`. gpui-shell writes them into the mod folder on its
  own; they are not part of upstream. The upstream `office-peek` mod is not shipped.
- **User config:** none. The edits read only herdr terminal labels, so this mod needs no `local.json`.

## Local edits

| Edit | Files | What it does |
| --- | --- | --- |
| Themes lookup on Windows | `main.js` | The theme folder is listed with the runtime's `readdir` (`fs/promises`); `/bin/ls` is only the fallback. Upstream used `/bin/ls`, which does not exist on Windows, so no themes were found. |
| Board rooms | `rooms.js` | `BOARD_ROOMS`, `boardRooms()`, `intoRooms()`: a terminal with the herdr label `pickup=manager`, `pickup=reviewer` or `pickup=yes` is moved into a room of its own. Only agents move; a plain shell stays in its space. |
| Manager's office | `rooms.js` | Room for `pickup=manager`, violet rug, drawn first. |
| Review room | `rooms.js` | Room for `pickup=reviewer`, pink rug, drawn second. |
| Pool | `rooms.js` | Room for `pickup=yes` (pool workers), amber rug, drawn third. |
| Rooms before spaces | `people.js` | `groupsOf()` groups by `person.room` when set, and puts the board rooms first, in `BOARD_ROOMS` order. |
| Desk placement | `place.js` | A desk sits on the rug of `person.room` when set, else its space. |
| Room look | `draw.js` | A rug may set its own border width (`tint.border`) and label colour (`tint.label`). |
| Task bubble | `draw.js` | `doingOf()` + `taskBubble()`: a quiet bubble over each agent with the board task it works on ("TASK-n · keywords", "Review TASK-n · …", "Agent_Comms"), read from the shared key `taskboard.doing` that the taskboard strip writes. The blocked "needs your OK" bubble wins. Without the taskboard mod the key is empty and nothing is drawn. |
| Usage clock | `usage.js`, `place.js`, `draw.js`, `main.js` | A wall clock (ring lit by the 5h session-limit %) and a "Shift change HH:MM" poster in the lounge between coffee machine and shelf, read from `<board_dir>/usage/usage.json` (`local.json`, `readUsage()`; docs/CONTRACT.md section 14). Nothing is drawn without the file. |
| Floor uses the rooms | `main.js` | The visible people are passed through `intoRooms(..., boardRooms(terminals()))`. |

Room names are fixed texts ("Manager's office", "Review room", "Pool"); no user names appear in the mod.
To add a room for another board role, add one row to `BOARD_ROOMS` in `rooms.js`.

## Updating from upstream

Diff this folder against the base commit to get the edits (the one-line changes in `place.js` and
`draw.js` carry no comment), take the new upstream `mods/office`, re-apply them, and run `herdr-app check`
on the folder.
