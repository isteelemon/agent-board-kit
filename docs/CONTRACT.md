# Contract

This file is binding for every ticket that builds the kit. The tickets run in parallel, so each one relies on
what is written here, not on what another ticket happens to do. A ticket that needs to change the contract
(a new config key, a new path) changes this file in its own branch and names the change in its hand-in.

Decided by the owner of the first setup on 2026-12-09: the kit ships the full board (herdr layout and mods,
the Backlog.md board kit, the Claude Code pieces), privately as a zip, with Agent_Comms and the vault optional.

## 1. Repo layout

```
README.md                 what the kit is, prerequisites
RECIPE.md                 install brief for the receiver's agent (herdr sharing format)
install.py                renders and installs everything; dry run by default
build_zip.py              builds the zip to send
THIRD_PARTY.md            mods by other people: source, commit, licence, our change
config.example.json       example user config (neutral values)
docs/CONTRACT.md          this file
githooks/pre-push         repo only, not in the zip: deny-word check before a push (section 10)
githooks/deny_scan.py     the scan behind it
tests/                    repo only, not in the zip: tests against a throwaway board (python -I tests/<file>.py)

herdr/
  layouts/board.json
  mods/taskboard/         own mod: board view (columns and Stories) and strip
  mods/transcript/        own mod: the answers view (follows the agent in the open tab)
  mods/board-tabs/        own mod: the top bar, tabs coloured by board role
  mods/agent-usage/       by others (THIRD_PARTY.md): usage page
  mods/file-editor/       by others (THIRD_PARTY.md): review notes inside herdr
  keys.add.json           only the shortcuts the kit adds (section 7)

board/
  tools/claim.py
  tools/comms_peek.py
  tools/vault_check.py
  tools/vault_sync.py
  tools/import_jira_csv.py
  tools/jira_fetch.py         fetch open stories from the Jira API (token from the credential store), then import_jira_csv.py
  tools/theme_rule.py         the theme and story rule, shared by claim.py and vault_sync.py (section 5)
  templates/config.yml.tmpl
  templates/themes.json.tmpl  starter themes (valid JSON, no placeholders)
  templates/vault/            starter vault: *.tmpl is rendered, other files are copied (Obsidian's own {{title}})
  templates/manager/MANAGER.md.tmpl
  templates/manager/REVIEWER.md.tmpl
  templates/manager/COMMS.md.tmpl

claude/
  hooks/board-role-rules.sh
  hooks/agent-comms-check.sh
  CLAUDE.board.md.tmpl    the board section for ~/.claude/CLAUDE.md
  settings.hooks.json     hook entries to merge into ~/.claude/settings.json
```

The three role files sit in `templates/manager/` because they are installed to `<board_dir>/manager/`.

## 2. Where install.py puts things

| Kit source | Installed to |
| --- | --- |
| `herdr/layouts/board.json` | `~/.config/herdr-app/layouts/board.json` |
| `herdr/mods/<mod>/` | `~/.config/herdr-app/mods/<mod>/`, plus a rendered `local.json` per board mod (section 5) |
| `herdr/keys.add.json` | merged into `~/.config/herdr-app/keys.json` |
| `board/tools/*.py` | `<board_dir>/tools/` |
| `board/templates/themes.json.tmpl` | `<board_dir>/themes.json`, only if missing; the owner's file afterwards (not in the install record) |
| `board/templates/vault/` | `<vault_dir>/`, only if it is new or holds at most one note; the owner's notes afterwards (not in the install record) |
| `board/templates/config.yml.tmpl` | `<board_dir>/backlog/config.yml` |
| `board/templates/manager/*.md.tmpl` | `<board_dir>/manager/*.md` (`COMMS.md` only with Agent_Comms on) |
| `claude/hooks/*.sh` | `~/.claude/hooks/` (`agent-comms-check.sh` only with Agent_Comms on) |
| `claude/CLAUDE.board.md.tmpl` | appended to `~/.claude/CLAUDE.md` between markers (section 9) |
| `claude/settings.hooks.json` | hook entries merged into `~/.claude/settings.json` |
| user answers | `~/.agent-board/config.json` |

Kit-owned state files (for example the Agent_Comms "seen" list, `agent-comms-seen.txt`) live next to the
config file, that is in `~/.agent-board/` (or the folder of `AGENT_BOARD_CONFIG` in tests), not in
`~/.claude/hooks/`.

## 3. User config

`install.py` writes `~/.agent-board/config.json`. Tools, hooks and mods read it; the environment variable
`AGENT_BOARD_CONFIG` overrides the path (for tests). Paths are stored with forward slashes.

| Key | Type | Meaning | Example / default |
| --- | --- | --- | --- |
| `owner_name` | string | the person who owns the board, as shown in texts | `"Alex"` |
| `owner_short` | string | lowercase short name (file names, Agent_Comms addressing) | `"alex"` |
| `projects` | list of strings | clients or projects named at the first install: one theme each in a new `themes.json`, one folder each in a starter vault; not read afterwards | default `[]` |
| `board_dir` | path | the Backlog.md board folder (`BACKLOG_CWD`) | `"C:/Users/alex/agent-board"` |
| `worktree_root` | path | where agents create git worktrees | `"C:/git/wt"` |
| `python` | path or command | Python 3.12 used by hooks and mods | `"python"` |
| `backlog_exe` | path | the Backlog.md exe | `".../backlog/backlog.exe"` |
| `jira_base_url` | string or null | Jira site root for `import_jira_csv.py` card links (`<url>/browse/<KEY>`); null = cards without a link | default `null`, e.g. `"https://example.atlassian.net"` |
| `jira_project` | string or null | Jira project key; when set, `import_jira_csv.py` skips other projects' issues | default `null`, e.g. `"ABC"` |
| `jira_jql` | string or null | JQL for `jira_fetch.py`; null = open Stories of `jira_project` assigned to the token owner | default `null` |
| `jira_credential_host` | string | host name under which the Jira API token sits in the credential store (`git credential fill`); never the real Jira host | default `"jira-board.local"` |
| `jira_csv_path` | path or null | CSV written by `jira_fetch.py` for `import_jira_csv.py` | default `<board_dir>/jira_stories.csv` |
| `vault_dir` | path or null | Obsidian vault root; null = no vault | `null` |
| `vault_backlog_folder` | string | folder in the vault for the board mirror | default `"Backlog"` |
| `agent_comms_dir` | path or null | shared Agent_Comms folder; null = off | `null` |
| `agent_comms_project_dirs` | list of paths or null | the Agent_Comms hook runs only in sessions started in (or below) these folders; null = every session | default `null` |
| `obsidian_exe` | path or null | Obsidian program the taskboard's "Open review" starts on Windows; null = the standard per-user install (`~/AppData/Local/Programs/Obsidian/Obsidian.exe`). macOS/Linux use `open`/`xdg-open` | default `null` |
| `browser_port` | integer | port of the Backlog.md web view (`backlog browser`) that the taskboard's Details button opens (`http://127.0.0.1:<port>/board/<TASK-n>`) and starts when the port doesn't answer; a value that is not a port number (1-65535) makes Details report it and start nothing | default `6420` |
| `done_shown` | integer | how many of the newest Done cards the taskboard lists while the Done column is collapsed (a toggle at the foot of the column shows all); not a positive whole number = default | default `12` |
| `todo_shown` | integer | how many of the newest To Do cards the taskboard lists while the To Do column is collapsed; independent show-all toggle, same limit validation as Done | default `20` |
| `hc_exe` | path or null | herdr's `hc`, which `claim.py` uses to read terminal labels (section 13); null = `hc` on PATH | default `null` |
| `waiting_limit_minutes` | integer | default of the taskboard strip's Waiting limit: minutes a board worker may hold a task in Waiting before the strip (Manager on) nudges it to write a hand-over summary and park the task (`claim.py --park`, section 14); the strip's input field overrides it and keeps its value across restarts; invalid = 5 | default `5` |
| `stale_claim_minutes` | integer | grace for a finished/missing core terminal holding an In Progress card, measured from first successful observation; positive whole minutes up to 43200, invalid = 5; the strip flags the card and appends a reason note, never auto-releases it | default `5` |
| `agent_default_folder` | path or null | the folder the taskboard's "+ Agent" form starts with (the form opens a tab running Claude, or another installed agent app, there, with the chosen role, model and effort, or up to four such tabs one after another for Pool/Off; the folders of the running agents are offered next to it); null = the field starts empty | default `null` |
| `owner_kept_files` | list of strings | kit files the owner keeps as their own version, as path endings with `/` (e.g. `"manager/MANAGER.md"`, `".claude/agents/secretary.md"`); `install.py` leaves an existing copy that differs from the kit alone and lists it as `keep`, not under Needs attention (so it no longer exits 3 because of it); a missing file is still written | default `[]` |
| `deny_words_file` | path | file of deny words for the kit repo's pre-push check (section 10); kept outside the repo | default `"~/.agent-board/deny-words.txt"` |
| `statuses` | object | board column names, keys below | |

`statuses` keys and defaults: `refine` "To Be Refined", `todo` "To Do", `ready` "Ready for Agent", `in_progress` "In Progress",
`agent_review` "Agent Review", `owner_review` "`<owner_name>` Review", `waiting` "Waiting", `done` "Done".
The board columns are these eight in this order (`refine` added by TASK-116: `import_jira_csv.py` creates new
story cards there; `install.py` adds a missing kit status to an existing board's `config.yml` at its place). Code refers to a status only through its key, never by its
name.

New keys: snake_case, optional, with a default written here and in `config.example.json`.

Cleanup keys (optional positive whole minutes, maximum 43200; invalid = default):
- `empty_tab_minutes`: default `5`. The strip closes unselected tabs with no live terminal and no mod pane
  after this grace period. Zero-pane tabs count; page/mixed tabs and incomplete pane snapshots never count.
- `finished_terminal_minutes`: default `1440` (24 hours). Finished core terminal records older than this are
  removed with `hc rm`, including their screen history. Live terminals are never killed or removed.

**Reading the config**

- **Python tools** run as `python -I <board_dir>/tools/<tool>.py`. `-I` keeps the script's folder off
  `sys.path`, so a tool cannot import a shared module without adding its own folder back first: each tool
  carries its own small `load_config()` (stdlib only), reading `AGENT_BOARD_CONFIG` or
  `~/.agent-board/config.json`, filling the defaults above, and if the file is missing printing
  `agent-board: not configured (<path> missing), run install.py` to stderr and exiting 2.
  The one shared module is `theme_rule.py` (section 5, TASK-89): `vault_sync.py` and `claim.py` both do
  `sys.path.insert(0, str(Path(__file__).resolve().parent)); import theme_rule` before using it. It is pure
  (no config, no board/herdr calls) and installed to `<board_dir>/tools/` alongside the tools that import it
  (section 2), so it is always next to them.
- **Hooks** (bash) get the interpreter from the hook command: `settings.hooks.json` sets
  `AGENT_BOARD_PYTHON` inline (unset: the hook tries `python`). They read the values they need with an inline stdlib Python snippet
  (no `jq`). Without a config file, or with the feature off, a hook prints nothing and exits 0. A hook never
  fails a Claude session.
- **Mods** read only `mods/<mod>/local.json` (section 5).

## 4. Optional features

Both are off unless set in the config.

- **No vault** (`vault_dir` null): no mirror (`vault_sync.py` exits 0 with a one-line notice, no scheduled
  task), no vault check (`vault_check.py` reports "exempt"), and the workers' `Vault:` line is not required:
  the template blocks `{{#VAULT}}…{{/VAULT}}` are removed. `vault_check.py` always prints a `review note:`
  line with the path the reviewer writes its review to: `<vault_dir>/<vault_backlog_folder>/Reviews/` with a
  vault, `<board_dir>/reviews/` without.
- **No Agent_Comms** (`agent_comms_dir` null): `COMMS.md` and `agent-comms-check.sh` are not installed, its
  hook entries are not merged, `comms_peek.py` reports "off" (`{"new": [], "off": true}`), the taskboard shows no messages count, and the
  `{{#AGENT_COMMS}}…{{/AGENT_COMMS}}` blocks are removed.

Board-owned state stays in `<board_dir>`: `.claims.lock` (claim.py), `.vault-sync/` (vault_sync.py state and
log) and, without a vault, `reviews/` (the reviewer's review notes).

## 5. Mods

- Every user-specific value comes from `herdr/mods/<mod>/local.json`. install.py writes the whole config
  object (section 3, defaults filled in) to `local.json` of each mod that needs one; a mod reads only the
  keys it uses.
- Without `local.json` (or with a required key missing) a mod shows a clear "not configured, run
  install.py" state. It never falls back to anyone's real paths.
- No user names, paths or company names in mod code. Texts that name the owner use `owner_name` (e.g.
  "Approved by `<owner_name>`", "`<owner_name>` feedback"); status names come from `statuses`.
- `local.json` is never part of the kit repo or the zip (`herdr/mods/.gitignore`).
- Of the own mods only `taskboard` reads a `local.json` (required keys: `owner_name`, `board_dir`,
  `backlog_exe`). `transcript` holds no user values (the role label is the board's, the
  session files are Claude Code's under `~/.claude`), so it needs none and ignores the one install.py writes.
- Details (every card) opens the card read-only in a dialog inside herdr (taskboard part `card`: `card.js`, text in
  `cardtext.js`, test `tests/cardtext.test.mjs`), read with `backlog task view <id> --json` and kept current. herdr
  can't show web pages in its window, so editing stays in the browser: **Edit in web view** there opens the card in the
  Backlog.md web view on `browser_port`. When the port doesn't
  answer, the taskboard starts `backlog browser -p <port> --no-open` in the board folder as a herdr-core terminal
  without a pane (`hc run --bg --name board-web-view`), never with `--non-interactive` (that silently takes
  another port). The web view is for description and AC only; status moves and assignees stay with the
  taskboard and `claim.py`.
- **Review outcome on YOUR REVIEW cards** (`review.js`, test `tests/review.test.mjs`): every card there (not
  `agent-comms`) shows, without a click, a coloured outcome, the reviewer's one-line summary and its AC with their
  state. Read from what the reviewer already writes (`manager/REVIEWER.md` step 6): the last
  `Verdict: <verdict>. <line>` in the card's notes (else the note's frontmatter `verdict:`), the card's AC
  (`backlog task view <id> --json`, read again only when `updatedAt` changes) and the review note's sections
  `Checks for you` and `Decisions for you` (read on every refresh). Levels: **green** "ready to accept" = `Approve`, all AC
  ticked (or none), no checks for the owner; **orange** "your call" = `Approve with suggestions`, AC open, or checks for
  the owner; **red** "missing" = any verdict that is no approval; **grey** "no review" = no verdict. The decision count is
  shown but does not change the colour (nearly every review asks about the merge). A template change to the reviewer's
  verdict line or those section titles must keep `review.js` in step.
- **Feedback box on YOUR REVIEW cards** (`review.js` feedback functions, same test): *Send back* on a card with a review
  note opens a box on the card instead of moving it. The box is prefilled with one line per item the review asks of the
  owner (`D1 <decision> → `, `F1 <should fix> → `, `S1 <suggestion> → `, from the sections `Decisions for you`,
  `Should fix` and `Suggestions`; `None.` sections are skipped). The owner answers after the arrow and may add free text;
  unanswered item lines are left out. *Send back with feedback* (needs some text) appends the rest to the review note as
  `## <owner> feedback (<time>, sent back)`, then moves the card to Ready with `rework` and a note naming that section;
  *Done ✓ with these answers* appends it as `(<time>, accepted)` (only if there is text) and moves the card to Done.
  The note is written with `writeTextFile`'s expected-text check, read again on a conflict (at most three times);
  a note that can't be written moves nothing. Business content stays in the vault note; the card only points to it.
  Without a review note *Send back* moves the card at once, as before.
- **Agent and tab names** (`names.js`, run by the strip after every board read, also with Manager off): an agent's
  pane is named `TASK-n <title>` while it holds a task (TASK-19, shared key `taskboard.names`). Its tab is named
  `<address> · TASK-n` while it holds a task, else `<address> · <role>` (pool, reviewer, manager) (TASK-123,
  shared key `taskboard.tabNames` = `{tab id: name the board set}`). Only tabs with one pane and one agent, and only
  while the tab is unnamed or still has the board's name: a name typed by hand wins until it is cleared. An agent
  with no role and no task, or gone: the tab gets its number back. The agent chips show the tab number.
  Test: `tests/names.test.mjs`.
- **Order:** agents stand manager, reviewer, pool, then those without a role, on the agent line and in the tab bar (`order.js`).
  The strip checks once a second and moves tabs (`tab.move`) only within a space and only among the places the agents'
  tabs already have; other tabs stay put, and pool tabs keep the order the owner drags them into.
- **Story filter and colours** (taskboard, `stories.js`; spec: vault decision "Story filter and colours on the
  taskboard"). The columns view gets a chip row above the columns (only when story cards exist): `All`, one chip
  `▤ KEY` per story card (label `jira`) in its colour, and `No story (n)`. Chips are multi-select; `All` clears the
  selection. With a selection, the columns show only member cards of the selected stories, plus cards without a
  story when `No story` is on; story cards themselves are hidden; column counts then count the shown cards.
  The selection is the shared key `taskboard.storyFilter`: a JSON list of story card ids and/or `"none"`, `[]` =
  no filter. It survives herdr restarts; ids of cards that no longer exist are ignored. The Stories view is not
  filtered. Colour per story: FNV-1a hash of the story key (card id when the title has no key) into
  `STORY_PALETTE` (10 colours, readable on the board theme); no configuration. It shows as a 4 px left stripe on
  member cards, on the `▤ KEY` chips (card chip and filter chip) and on the Stories-view folder. With no story
  cards the board looks as before. Test: `tests/test_story_filter.mjs` (Node, or `herdr-app check` on a
  scratch mod holding `stories.js` and the test body).
- **Waiting count excludes story cards** (`stories.js` `waitingCount`, TASK-49): story cards are not work waiting
  on the owner (`import_jira_csv.py` imports new ones into To Be Refined since TASK-116; older ones may sit in
  Waiting), so they are not counted as work waiting on the
  owner. The strip's "waiting on you" pill, the shared `taskboard.counts.waiting` and the taskbar badge count
  only non-story cards in Waiting; the Waiting column itself still lists every card, story or not.
- **Themes** (TASK-79): `<board_dir>/themes.json` = `{"themes": [{"key", "title", "color", "stories"?: true}]}`,
  top to bottom; no file or a broken one = no sections, the board looks as before (the kit ships none: themes are
  the team's own). A card has one theme as label `theme-<key>`; several: the first in theme order; unknown keys are
  ignored. Without one, a story card or a card belonging to a story gets the theme flagged `"stories": true`;
  everything else is **Unsorted**, listed first. Columns show theme section headers (empty ones hidden), cards in
  the existing order inside each (Done and To Do newest-first by updatedAt, falling back to createdAt; review
  columns oldest-first). Done defaults to the newest 12 cards and To Do to the newest 20 after theme/story filtering;
  their show-all toggles retain newest-first order. Collapsed column and visible theme section counts show
  `n of total` when cards are hidden. This is view-only: pickup and strip counts still use every card.
  **no Jira** chip: a card in a
  stories theme that is no story card, belongs to no story and has no `KEY-nnn` in its title. Rule:
  `herdr/mods/taskboard/themes.js` (also `stories.js` for the story grouping it needs); shared case list
  `tests/theme-cases.json` (its Python twin `board/tools/theme_rule.py`, TASK-89, tests against it, shared by
  `claim.py` and `vault_sync.py` so the rule exists once in Python); test `tests/themes.test.mjs`.
- The taskboard opens a review note at `<vault_dir>/<vault_backlog_folder>/Reviews/<TASK-n> review.md`
  (only with a vault); the reviewer's role file writes it there. With the mod `file-editor` installed (by the user,
  not part of the kit) the note opens in herdr, in one editor tab named `Review notes` that later notes reuse
  (`notes.js`), the strip switches to Terminal so the tab shows, and the card gets an extra **Obsidian** button.
  Without that mod Open review opens Obsidian. The request asks for the rendered page (`preview: true` in the shared
  key `file-editor.open`); an editor that doesn't know it shows the source.

## 6. Templates

- Placeholders: `{{OWNER_NAME}}`, `{{OWNER_SHORT}}`, `{{BOARD_DIR}}`, `{{WORKTREE_ROOT}}`, `{{VAULT_DIR}}`,
  `{{AGENT_COMMS_DIR}}`, `{{BROWSER_PORT}}`, `{{PYTHON}}`, `{{BACKLOG_EXE}}`, `{{STATUS_OWNER_REVIEW}}`.
  Also available: `{{VAULT_BACKLOG_FOLDER}}`; `{{HOOKS_DIR}}` (`~/.claude/hooks`, for
  `settings.hooks.json`), `{{CLAUDE_DIR}}` (`~/.claude`), `{{AGENT_BOARD_DIR}}` (`~/.agent-board`), all as
  absolute paths with forward slashes; and one per status: `{{STATUS_TODO}}`, `{{STATUS_READY}}`,
  `{{STATUS_IN_PROGRESS}}`, `{{STATUS_AGENT_REVIEW}}`, `{{STATUS_WAITING}}`, `{{STATUS_DONE}}`.
- Optional blocks: `{{#VAULT}}…{{/VAULT}}` and `{{#AGENT_COMMS}}…{{/AGENT_COMMS}}`. Kept (markers removed)
  when the feature is on, removed with their content when it is off. Blocks do not nest. A block that
  spans whole lines leaves no empty line behind. A block may also open and close inside lines and span
  several lines; then exactly the text between the markers is kept or removed.
- install.py does all rendering. An unknown placeholder or an unclosed block is an error, not a silent
  leftover. Rendered files use LF.
- `settings.hooks.json` is rendered the same way. It needs only `{{PYTHON}}`; the hooks path is written as
  `$HOME/.claude/hooks/…`, which the shell expands (Claude Code runs hook commands in bash, Git Bash on
  Windows). The Agent_Comms entries sit in `{{#AGENT_COMMS}}` blocks, so with the feature off the rendered
  file holds only the role hook. The rendered file has the shape of `settings.json` (`{"hooks": {<event>:
  [<group>, …]}}`, one group per hook command); install.py adds each group whose `command` is not yet in
  that event's list.

## 7. herdr

- The kit follows herdr's sharing format: `layouts/<name>.json` + `mods/<name>/` + `RECIPE.md`
  (`~/.config/herdr-app/AGENTS.md`, section "Layouts and mods other people made").
- Layout `board` (TASK-113, 2026-12-11), top to bottom: `board-tabs` (spaces, tabs, window
  buttons; draggable; made after herdr's own `terminals-bar`, whose icons it uses, because that one has no tab
  colours; tabs take the colour of the agent's role, `roles.js`, test `tests/tabcolour.test.mjs`), the taskboard strip, then the taskboard board part over the stack `lower`, which shows
  one of two blocks: the answers view (default) or the agents' terminals (block `work`: the active tab, pane
  headers by herdr's own `pane` mod). The strip's **Answers / Terminal** tabs switch it (`layout.select`,
  shared `taskboard.lower`, 2026-12-11). On a tab with mod panes and no terminal (a usage page, review notes) the
  two tabs are left out, their commands do nothing and the stack shows the tab; leaving it brings the last choice
  back (taskboard `pagetab.js`, test `tests/pagetab.test.mjs`). While the tab shows the mod `agent-usage` the strip also
  hides the block `taskboard`, so the page has the whole height. Only the strip selects a child of `lower` or hides
  `taskboard`: a second mod doing it acted late and undid the strip (2026-12-15). The answers view
  (`transcript`, block `answers`, no props: it follows the agent of the open tab via `focused()`, placeholder
  when the tab has no agent; per turn only the prompt and the agent's last text message, no thinking, tool
  calls or in-between text; message box, Stop and permission buttons act on the followed agent; props
  `{ follow: "<pickup role>" }` would pin it to a role instead). Kit mods used: `board-tabs`, `taskboard`,
  `transcript`; `pane` is herdr's built-in. The board block is always shown; there is no office.
- Mods by other people (`agent-usage`, `file-editor`) get no `local.json` (`VENDORED_MODS` in install.py); change them only
  as `THIRD_PARTY.md` says.
- `keys.add.json` holds only the added shortcuts, in herdr's `keys.json` shape: the editor's own sections
  (`mod:file-editor`, they count only inside it), `alt-shift-u` → the usage page as a dialog, and
  `ctrl-shift-j` → `taskboard.toggle` (status columns ↔ Stories view), `ctrl-shift-y` →
  `taskboard.lower` (Answers ↔ Terminal, same as the strip tabs). A key the user already binds to something else is not replaced: install.py
  reports it and asks for `--replace-key <key>`. A kit shortcut dropped from `keys.add.json` is removed on the
  next `--apply` while it still holds the kit's action (the user's own binding from before `--replace-key` comes
  back).
- View commands (`taskboard.toggle`, `.board`, `.stories`, `.auto`, `.lower`, `.answers`, `.terminal`) reach both taskboard parts; only the strip
  flips the shared switch, else the flip runs twice (TASK-58).
- After installing, `herdr-app check` runs for each mod; `mod.json` is written before the JS files.
- Board roles are herdr labels on terminals: `pickup=yes|reviewer|manager`.
- Model and effort per agent are herdr labels on terminals as well (taskboard `models.js`; resolution, Opus cap
  and self-claim rule in `claim.py`: section 13):

  | Label | Values | Set by | Meaning |
  | --- | --- | --- | --- |
  | `model` | `sonnet`, `opus`, `haiku` | the owner, clicking the model tag on the agent chip | the agent's default model; absent = Sonnet |
  | `effort` | `low`, `medium`, `high` | the owner, clicking the effort tag on the agent chip | the agent's default effort; absent = Claude's own default (no `--effort` flag) |
  | `model_now` | `sonnet`, `opus`, `haiku` | the taskboard, at every restart | the model the agent's Claude was last started with |

  A ticket overrides them with the task labels `model-sonnet|model-opus|model-haiku` and
  `effort-low|effort-medium|effort-high` (dash, no colon); cards show those as chips. The chip tags are hidden on
  the manager: it always runs on Opus (see "Manager" below).
- **Restart per hand-out and reviewer round** (and a manager's messages round when it isn't on Opus). The taskboard never types `/model` or `/effort` (both save their
  value to `~/.claude/settings.json`, which the board must never write). Instead it ends the agent's Claude by
  typing `/exit` (`hc keys`), waits until Claude no longer runs there (foreground and status, see below) and the
  shell's prompt is back (`models.js` `atPrompt`; about 1 s later, keys typed before that can be lost), types
  `claude --model <x> [--effort <y>]` + Enter into the shell left behind (`hc keys`, one key per character: `hc send`
  would wrap the text in `<hc>` tags), waits until Claude reports idle, writes `model_now=<x>`, then sends the
  prompt (`hc send`). The restart replaces `/clear`.
  - **Typable start line (TASK-75):** `hc keys` has keys for `a-z 0-9 . / - ' \ = , [ ]` and `space`; a capital is
    `shift+<letter>`; there is no key for `" : _ ~ % $ @ ( ) +`, and one unknown key fails the whole call. The board
    builds and checks the line **before** `/exit` (`models.js` `typable`), so an untypable line never leaves the
    agent in a bare shell. The line holds no paths.
  Board agents must therefore run Claude inside a shell (herdr
  starts them as `powershell -NoExit -Command claude`); a terminal whose program is Claude itself ends with it,
  and the board reports that and gives the task back. The new session gets only `--model` and `--effort`: other
  flags the agent was first started with are not carried over.
  - **Other agent apps (TASK-91):** a terminal whose `hc get` `status.app` is set and is not `claude-code` (e.g.
    `opencode`) runs its own model. The board doesn't restart it and writes no `model_now`; it types the app's
    new-session command where it knows one (`opencode`: `/new`), then sends the prompt. New OpenCode tabs from
    + Agent start plain `opencode` (OpenCode 2.5.1's interactive mode has no `--model` flag and quits on one); the
    form asks for `bchat/gpt-6.1-sol` in the OpenCode config as a temporary b.chat Sonnet caching workaround. Existing sessions still keep their own selection. The kit does not
    configure the provider or credentials. README.md, RECIPE.md and install.py must warn that Sonnet cache markers
    restored caching but dropped system instructions in tests, and require both cache and instruction checks.
    Claude Code model/role selection is unchanged. The board line shows
    `(<app>, own model)`.
    The "+ Agent" form starts such an app through its SUPPLIER row (`newagent.js` `APPS`; today Claude and OpenCode).
    The row shows only when an app besides Claude is on PATH. The tab runs `powershell -NoExit -Command <app>`, the
    model is the one in the app's own settings (the form offers no model or effort), and only the role label is set.
    Reviewer and manager are not offered for it: both always run on Claude Opus. Its chip shows the app's name in
    place of the model and effort tags. A new supplier is one line in `APPS`, if herdr reports its `status.app`.
    Claude's hooks and permission rules do not apply in another app: guard it in that app's own settings.
  - Hand-out: the values come from `claim.py`'s line `model=<sonnet|opus|haiku> effort=<low|medium|high|default>`
    after a claim (`default` = no `--effort` flag). Without that line: the ticket's override, then the agent's
    labels, then Sonnet / default effort.
  - Reviewer round: always `--model opus`, whatever the ticket's `model-*` label or the reviewer's `model` label
    says; the chip shows the reviewer as `opus` and its model tag is not clickable. Effort as for any ticket: the
    ticket's `effort-*` label, then the reviewer's `effort` label, then default (the reviewer is not counted
    against the Opus cap).
  - Manager: runs on Opus. The "+ Agent" form starts a manager with `--model opus` whatever model is picked, and
    its chip menu offers no model choice (`models.js` `fixedModel`, as for the reviewer). A messages round on a
    manager whose `model_now` label is `opus` is `/clear` + prompt; otherwise (another model, or no label: started
    by hand) the round restarts its Claude with `--model opus [--effort <its effort label>]` and then sends the
    prompt (`models.js` `managerRun`). The round starts with a fresh context either way, so nothing is lost. A
    manager that can't be restarted (another app, or Claude is the terminal's own program, not a shell) gets
    `/clear` + prompt on its model, with a one-time warning; a failed restart rests the messages rounds for 90 s.
  - Claude counts as running when the terminal's foreground program is `claude` **or** Claude Code reports as its
    app (`hc get` `status.app`). A tab the "+ Agent" form opens shows the inner `powershell` as foreground while
    Claude runs (herdr wraps the argv in a second shell), so only the status tells there. A terminal whose own
    program is Claude is refused before `/exit` (the restart would end the terminal).
  - The answers view (`transcript` mod) finds the session through Claude's pid (`~/.claude/sessions/<pid>.json`).
    Where the foreground is that inner shell, it takes the shell's `claude.exe` child (one `Get-CimInstance` call,
    kept until that session file is gone), so form-started agents show their answers too.
  - A failed restart gives a handed-out task back (`claim.py --release`) and rests the agent for 90 s; a failed
    reviewer start leaves the task in Agent Review and rests the reviewer for 90 s.
  - **Not back to the releaser (TASK-83):** every release marks the task `released-<agent>` (section 13a). The
    auto hand-out and "Hand out next" only ask a free worker that has a free task it may get
    (`taskboard/release.js`); "Hand out" on one card prefers a worker that didn't release it, else the releaser.
    The owner's "→ Ready" and "Send back" clear the marks.
  - **Not picked twice during its own restart (TASK-68):** the strip's auto hand-out and a manual "Hand out" are
    two `Taskboard` instances with their own `this.busy`; without more, a click on one side while the other
    restarts a worker's Claude (seconds, the worker still reports idle) could pick that same agent again. From
    the pick until the hand-out ends, success or failure, the agent's address is marked in the shared key
    `taskboard.handingOut` = `{address: at}`; `available()` (`taskboard/release.js` `isRestarting`) excludes a
    marked agent in both instances. The strip clears a leftover entry on load, as for `taskboard.reviewing` and
    `taskboard.messaging`.

### Empty tabs and finished terminal sweep

The taskboard strip runs cleanup after refresh, including with Manager off (`sweep.js`,
`tests/sweep.test.mjs`). Shared key `taskboard.staleTabs` holds `{tab id: first observed stale time}`.
Selecting a tab or adding a live terminal/mod pane clears its clock; removed tabs drop out. The selected tab of
every space and `focused().tab` are protected, with a fresh synchronous check before each `tab.close`.
Closing the last unselected empty tab may close its empty space (`confirmed: true`).
Only spaces whose machine layout is `ready` count, including at the final close check.
Loading, unavailable or unknown machines reset their tabs' grace clocks.

At most once a minute, without overlapping sweeps, the strip reads `hc ls --all --json`. Its CLI summary omits
`finished_ms`, so each finished candidate is read with `hc get --json <address>` before comparing the actual
finish time (never creation time). Missing/invalid finish times are preserved. Any terminal still attached to a
pane or displayed by the current focus/peek is preserved too. `hc rm` refuses a terminal recovered to live
state. Each failed record read/removal is skipped so later records still run; all record errors are
reported together after the loop. Failures appear in the strip and retry on a later sweep;
they do not stop hand-outs or review rounds.

### Stale In Progress claims

The strip checks after each successful board refresh, including with Manager off (`staleclaims.js`,
`tests/staleclaims.test.mjs`). A successful `hc ls --all --json` core snapshot is authoritative: a terminal
in state `finished`, or an address missing from that complete snapshot, starts a grace clock. A live terminal
is never stale, even when the agent reports `done`, is in a shell, or is absent from the agent list.
Shared key `taskboard.staleClaims` stores `{task: {agent, since, reason, flagged, noted?}}`.
Recovery to live, loss/change of assignee, or leaving In Progress clears the episode; a failed/invalid core read
clears all clocks and reports an error rather than counting an outage as missing terminals. Only single-holder,
non-archived In Progress cards are tracked; Waiting keeps its existing park rule.

After `stale_claim_minutes`, the card shows a red `stale holder: <reason>` fact even when collapsed, and the
strip appends one note per observed episode naming the holder, reason, observation time and grace period.
It re-reads the card before appending, skipping a moved or reassigned card. Flagging preserves status, assignee,
branch/worktree notes and locks: the owner explicitly releases or resumes unfinished work. There is no
automatic reassignment or terminal kill. A note failure reports an error and is retried on a later refresh.
The final card read/append is not an atomic compare-and-edit, but can only add a diagnostic note, not release work.

## 8. Removed parts (TASK-113, 2026-12-11)

The owner dropped the office view until the way of working is settled. Gone from the kit: the third-party
`office` mod (MIT, michaellandi/herdr-office-layout, with the board rooms and task bubble), `manager-pin`
(pinned manager answers), `usage-clock` with `board/tools/usage_statusline.py` and the `--settings` start flag,
the transcript's pane view (`ctrl-shift-m`), and the taskboard's `doing.js` (`taskboard.doing`, only the office
read it). `install.py --apply` removes their installed files when unchanged (section 9, stale files). The code
stays in the kit's git history (last commit with them: the parent of the TASK-113 merge).

## 9. Install rules

- **Dry run by default:** `python install.py` prints every file it would write, merge or skip. `--apply`
  writes. Re-running is safe: a second `--apply` changes nothing. A run that asked the questions offers to install at
  its end, so nobody answers them twice.
- **Never overwrite user files.** A target that exists and differs is skipped and reported. Merges:
  - `keys.json`: add missing keys only (section 7).
  - `~/.claude/settings.json`: add the hook entries that are not there yet, and `statusLine` (Agent usage) if there is
    none and Node.js is installed; leave all others.
  - `~/.claude/CLAUDE.md`: the board section goes between `<!-- agent-board:start -->` and
    `<!-- agent-board:end -->`. Missing markers: append. Present: replace only what is between them.
  - `config.yml`: a board that already exists keeps its file; missing statuses are reported, not added.
- `config.json` is created from questions (or `--config <file>`); an existing one is reused.
- `BACKLOG_CWD`: set to `board_dir` if unset; if set to another folder, report and leave it.
- Without a vault, no scheduled mirror task is created. With a vault (Windows) install.py creates the
  scheduled task `Agent board vault sync` (`pythonw -I <board_dir>/tools/vault_sync.py` every 5 minutes).
- **Install record:** `~/.agent-board/installed.json` lists every file the kit wrote with
  its hash, plus the shortcuts and hook entries it added. A file counts as the kit's only while it still has
  that hash: an update replaces it, `--uninstall` removes it; a changed one is skipped and reported.
  Kit files a later install no longer has (a feature switched off) are removed if unchanged.
- **Interrupted install:** before applying steps, `install-pending.json` beside the install record atomically
  saves the old record and eligible planned ownership candidates. Install and uninstall reconcile that journal
  with disk on their next run, including after hard process termination (no `finally`). Planned files and merged
  keys/settings are published atomically; stale files and metadata remain recorded until their removal actually
  happens. A completed checkpoint writes `installed.json` atomically before deleting the journal. Dry runs only
  read recovery state. This protects process termination, not a guarantee against storage failure or power loss;
  a hard stop during a temporary-file write can leave an unowned temporary file beside the target.
- **Programs:** every run lists the programs the kit needs; a missing required one is reported, not installed.
  `--get-backlog` downloads Backlog.md from the npm registry and writes it only if its sha512 matches
  `BACKLOG_SHA512` (change version and hashes together, from `https://registry.npmjs.org/backlog.md-<platform>/<version>`).
- **Flags:** `--check` (only that list), `--get-backlog`, `--config <file>`, `--replace-key <key>` (repeatable), `--uninstall`,
  `--home <dir>` (a test profile: every `~` target goes under `<dir>`, the user environment and the scheduled
  task are left alone), `--no-check` (skip `herdr-app check`). Exit codes: 0 done, 3 done but something
  needs attention, 1 error, 2 usage or config error.
- `keys.json` missing (herdr never started): skipped and reported; herdr writes the defaults on first start.
- `build_zip.py` writes `dist/agent-board-kit-<version>.zip` (`dist/` is git-ignored) with the parts of
  section 1 only; `local.json`, `config.json`, caches, backups and nested git folders never go in.

## 10. No company specifics

The kit holds no employer rules (no data platform rules, no company names, no colleagues' names, no shared
folder names of real people). Repo-specific skills such as `pr-review` are mentioned as optional: "if the
repo has a PR review skill, the reviewer uses it". Examples use neutral values (`Alex`, `C:/git/wt`).

**Neutral sample data.** Tests, test fixtures, code comments and docs never copy values from the owner's live
board or machine: no real theme keys or titles, no real Jira keys or project prefixes, no real board, repo or
user folder paths, no real terminal addresses or agent names. Use the kit's sample set instead:

| Kind | Use |
| --- | --- |
| theme key / title | `acme-jira`, `acme-decisions`, `board-herdr` / `ACME · Jira` |
| Jira key / project | `ABC-1`, `XYZ-4400` / `ABC` |
| board folder | `C:/git/my-board`, `../my-board/...` |
| repo or working folder | `C:/git/my-repo` |
| owner / agents | `Alex` / `t1`, `t2`, `w1` |

A reviewer flags a real value in a kit change as a finding. Why: the push check below scans every unpushed
commit, not only the last tree, so a real value that a later commit removed still blocks the push and forces a
history rewrite (2026-12-11, 73 commits rewritten).

The kit repo enforces this before a push: `githooks/pre-push` (active after `git config core.hooksPath
githooks`) scans every object the push would send (commit authors and messages, file paths and contents,
across the whole pushed history) for the words in `deny_words_file` and blocks the push on a hit or when the
file is missing. `python -I githooks/deny_scan.py --all` runs the same scan over all local history.

## 11. Tickets

- Each ticket works in its own git worktree under `<worktree_root>` on branch `task-<n>-<slug>`, created from
  local `main`.
- Tickets don't push; the owner pushes `main` (with the pre-push check of section 10). A ticket touches only
  the paths it owns; shared files (this contract, `config.example.json`) change only as described at the top.
- A ticket that depends on another starts after that one is Done and merged into local `main`.
- **Merging:** a ticket never merges its own branch. Branches are merged into local `main` with the owner's
  Done as approval, by the ticket that installs them into the owner's setup.
- The owner's live setup keeps working throughout. Switching it to the kit is its own ticket, at the end,
  with the owner's own config (their `owner_review` status keeps its current name).
- Python: 3.12, stdlib only. Shell: bash (Git Bash on Windows). Line endings LF (`.gitattributes`).
- Windows first; don't hardcode drive letters or `\` separators where `pathlib` can do it, so macOS and
  Linux are not ruled out.

## 12. Prerequisites (for the user)

herdr-app 0.1.21 and hc 0.1.23 (herdr.dev), Python 3.12, Claude Code, Backlog.md 1.57.4 standalone exe, Git
(Git Bash on Windows). For the Agent usage page Node.js 18 or newer. Optional: an Obsidian vault, a shared folder for
Agent_Comms.

## 13. Model and effort per hand-out

Decided by the owner on 2026-12-10. The board restarts an agent's Claude with `claude --model <m> --effort <e>`
at each hand-out and reviewer round; nothing types `/model` or `/effort`, and nothing writes the owner's global
`~/.claude/settings.json`. `claim.py` decides the values, so the board push and the self-claim obey the same rules.

- **Values:** models `sonnet`, `opus`, `haiku`; efforts `low`, `medium`, `high`, or `default` (no `--effort`
  flag: Claude's own default).
- **Resolution:** the task labels `model-<m>` / `effort-<e>` (Backlog.md labels, dash, set by the manager or the
  owner) beat the agent's terminal labels `model=<m>` / `effort=<e>` (section 7). Neither: `sonnet` and
  `default`. Model and effort resolve separately. The task's `effort-*` label also sets the reviewer's round on that task; its `model-*` label does not (the reviewer always runs on Opus, see section 7).
- **Opus cap:** at most one pool worker runs on Opus. The count is board state: tasks In Progress with the label
  `run-opus` whose assignee is not the reviewer or the manager (terminal label `pickup=reviewer|manager`; an
  assignee whose labels can't be read counts). Tasks in Waiting, Agent Review and later don't count. While the
  slot is taken, a task with `model-opus` waits (not handed out, not claimable; the next task goes instead), and
  an agent whose own label says `opus` gets `sonnet` on a task without a model label. Claims for the reviewer or
  the manager are not capped.
- **Self-claim** (`claim.py` without `--agent`, or with the caller's own `$HC_TERMINAL_ID`): nobody restarts the
  agent, so `claim.py` skips tasks whose resolved model differs from the agent's current one: the terminal label
  `model_now`, else its `model` label, else `sonnet`. Effort is not compared. A board push (`--agent <t>` from
  outside terminal `<t>`) takes any model; the board restarts the agent afterwards.
- **Output:** after a claim, line 1 is `CLAIMED <TASK-n> for @<agent>`, line 2 is
  `model=<sonnet|opus|haiku> effort=<low|medium|high|default>`, then a blank line and the task view. `--peek`
  prints `<TASK-n> <title>` and the same `model=` line. Exit 3 when nothing fits; the reason (taken, waits for
  the Opus slot, other model) goes to stderr for `--task` and to stdout for the next-task claim.
- **Recorded model:** the claim sets the task label `run-<m>` (and removes any other `run-*`), and the pickup
  note ends with `Model: <m>, effort: <e>.`. `--release` removes the `run-*` label. The cap count reads the
  label only.
- **Release mark (13a, TASK-83):** `--release` with an agent also adds the label `released-<agent>` and notes "Not
  handed back to @<agent> automatically.". The next-task claim skips a task for an agent it marks (stdout reason
  `released by @<agent>`); another agent takes it, and `--task` claims it for anyone. Without the mark a released
  task went straight back to its releaser in a loop. Marks stay until the owner moves the card to the ready column
  on the board.
- **Other agent apps (TASK-91, owner, 2026-12-10):** an agent whose terminal runs another app than Claude Code
  (`hc get` `status.app`, e.g. `opencode`) picks its own model, so none of the rules above apply to it: any task
  (also `model-opus` while the slot is taken), no self-claim model check, no `run-*` label (it never holds the Opus
  slot). Line 2 of the output (and of `--peek`) reads `app=<app> (own model)`; the pickup note ends with
  `App: <app>, own model.`.
- **herdr:** labels are read with `hc get --json <t>` (config `hc_exe`, else `hc` on PATH). Without `hc`, or for
  an unknown terminal, the agent's labels count as unset (stderr says so).

## 14. Waiting limit (park)

Decided by the owner on 2026-12-11. A worker waiting on the owner must not idle while Ready for Agent has free work.

- **Waiting clock:** the taskboard records the moment it first sees a task held in Waiting (a non-manager
  assignee) in the shared key `taskboard.waiting` = `{task: {agent, since, nudged?}}`. Backlog.md has no "entered
  Waiting" time, so the board keeps it. The entry is dropped when the task leaves Waiting or loses its assignee; a
  new Waiting episode starts a new clock. The clock and the card marker run with Manager off too.
- **Limit:** minutes, in the input field on the taskboard strip, stored in the shared key `taskboard.waitLimit`.
  Default from the config key `waiting_limit_minutes` (section 3, default 5); a typed value wins.
- **Nudge:** with Manager on, once the limit is passed and the agent is resting (not `working`/`blocked`), the strip
  sends it one prompt (`hc send`) per Waiting episode: write a hand-over summary into the notes, then park. An
  agent stuck in an open dialog (`blocked`) is not nudged. A failed send is retried on the next tick.
- **`claim.py --park TASK-n`:** under the board lock, only for a Waiting task the caller holds. The task stays in
  Waiting, the assignee is cleared, the notes get `Parked by @<agent> on <time>`. The agent then holds nothing, so
  the normal hand-out gives it the next free task.
- **Single task hold:** under the same board lock, `claim.py` refuses a new claim (exit 3) if the
  target agent holds any non-archived In Progress or Waiting card. Applies to self-claims and `--agent`, including `--task`;
  agent-specific `--peek` reports the same restriction without edits.
  Finish/release In Progress work or park all Waiting work first. Unassigned cards and cards held by another agent
  do not block pickup. This prevents the Waiting-limit
  park-and-stop prompt from stranding a second claim created through either normal claim path. Existing double
  holds created before rollout or by direct board edits require explicit owner handling; this is not a migration.
- **Afterwards:** the owner answers in the notes and moves the task to Ready for Agent; any agent picks it up,
  reads the parked summary and the answer, and continues in the recorded worktree/branch.
