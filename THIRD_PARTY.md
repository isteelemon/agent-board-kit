# Parts by other people

| Part | From | Licence | Changed |
| --- | --- | --- | --- |
| `herdr/mods/agent-usage` | [herdr-powertools](https://github.com/stefanoginella/herdr-powertools) by Stefano Ginella, `packages/agent-usage/mods/agent-usage`, commit `304c7c7` | Apache-2.0 | no |
| `herdr/mods/file-editor` | same, `packages/file-editor/mods/file-editor` | Apache-2.0 | one line, see below |

Each folder holds the licence (`LICENSE`) and the attribution (`NOTICE`). The upstream test files are left out.

**The change in `file-editor`:** `main.js`, `requests()` passes `preview` on, so the board's *Open review* shows a note
rendered instead of as source. It is marked "agent board kit".

**Update them:** copy the mod folder from a newer commit, delete `*.test.mjs`, keep `LICENSE` and `NOTICE`, make the change
above again, write the new commit into `NOTICE` and this file, and run `herdr-app check` on both. Don't add the upstream mod
`editor-links`: herdr writes it into `board.json`, which the installer would then skip as changed.

`herdr/mods/board-tabs` is the kit's own code, but its look and structure follow herdr's built-in mod `terminals-bar`, and it
shows that mod's icons from the user's herdr folder (they are not copied into the kit).

The programs the kit works with (herdr, Backlog.md, Claude Code, Obsidian, Node.js, Python, Git) are not part of it. Each has
its own licence; check that you may use them for your work.
