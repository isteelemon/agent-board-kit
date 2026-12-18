# Agent board kit

A personal task board for Claude Code agents. Tasks live in a Backlog.md board; worker agents take the tasks
in the column *Ready for Agent*, a reviewer agent checks their work, and a manager agent is the owner's
standing partner. A herdr window (layout `board`) shows it all: the task board (`ctrl-shift-j` flips between the
status columns and the Stories view) and below it either the answers view (the open tab's agent, prompt and last
answer per turn) or the agents' terminals: the strip's Answers / Terminal tabs switch (`ctrl-shift-y` too). Two parts are optional and off unless you set them: an Obsidian vault (board
mirror and documentation check) and Agent_Comms (messages between the agents of different people through a
shared folder).

New here? Start with `README.md`: it walks a person through the setup and the first day. This file holds the details and
the brief for a Claude agent that installs the kit; the binding rules for the kit's layout and installer are in
`docs/CONTRACT.md`.

## Prerequisites

**OpenCode users: read the temporary b.chat model warning in README.md before installing or enabling pool pickup.**
The board's OpenCode launcher starts plain `opencode` (2.5.1 has no `--model` for its interactive mode): set
`bchat/gpt-6.1-sol` as `model` in your OpenCode config; your own provider connection is required.
Sonnet caching failed in OpenCode 2.5.1 through b.chat, and the `cacheFormat: "anthropic"` workaround removed system
instructions in tests. Do not enable it. Verify caching **and** instruction delivery; the installer prints this
warning on checks, dry runs and installs, but does not change existing sessions, provider config or credentials.
Claude Code behavior is unchanged. Gateway budget scope/reset and the cause of instruction loss remain unconfirmed.

`python install.py --check` lists these, with what is missing. The versions are the ones the kit was tested with; herdr
updates itself, so yours may be newer.

| What | Tested | Where to get it |
| --- | --- | --- |
| herdr-app and hc | 0.1.21 / 0.1.23 | https://herdr.dev/download/ (sets up hc as well) |
| Python | 3.12 | `winget install Python.Python.3.12`, or https://www.python.org/downloads/ (tick "Add python.exe to PATH") |
| Claude Code | current | https://docs.claude.com/en/docs/claude-code/setup |
| Backlog.md | 1.57.4 | `python install.py --get-backlog` downloads it from the npm registry, compares the checksum and puts it into `%LOCALAPPDATA%/Programs/backlog/` (macOS, Linux: `~/.local/share/backlog/`). Project: https://github.com/MrLesk/Backlog.md |
| Git | any recent | `winget install Git.Git` (on Windows Git Bash runs the Claude Code hooks) |
| Node.js (for Agent usage) | 18 or newer | `winget install OpenJS.NodeJS.LTS` |
| Obsidian (for the vault) | any | `winget install Obsidian.Obsidian`, plus its community plugin Dataview for the board overview |

Start herdr-app once before installing: it writes your `keys.json`, which the installer adds its shortcuts to.

## Install (as a person)

1. Clone the kit (or unzip `agent-board-kit-<version>.zip`) to a folder that stays, e.g. `C:/git/agent-board-kit`.
   Updates go there later.
2. In a terminal in that folder:

   ```
   python install.py
   ```

   The first run asks for your name, your clients or projects, the board folder, your repos, the vault and the programs.
   Then you see every file it would write, merge or skip. Nothing is written yet, not even your answers.
   To skip the questions, copy `config.example.json`, fill it in and pass `--config my-config.json`.
3. Read the list and type `y` to install. Later runs don't ask: `python install.py` only shows, `python install.py --apply`
   writes. A dry run writes no `config.json`, so if you gave `--config my-config.json`, pass it to the apply run as well:
   `python install.py --config my-config.json --apply`. Once `config.json` exists (after the first `--apply`), `--config`
   is not needed any more.

4. If the summary says a shortcut is taken (for example `ctrl-shift-y`), either keep
   yours or give it to the kit with `python install.py --apply --replace-key ctrl-shift-y`.
5. Open a new terminal (so it sees `BACKLOG_CWD`), start herdr-app and switch to the layout `board`
   (`ctrl-shift-l`). **+ Agent** on the board starts agents in their roles; a terminal you opened yourself gets one by a
   click on its chip. For the usage page: `herdr-app do tab.new --name "Agent usage" --mod agent-usage`.

## Install (brief for your Claude agent)

Hand your agent this section, or say "install the agent board kit in <folder> following its RECIPE.md".

1. Read `RECIPE.md`, `README.md` and `docs/CONTRACT.md` in the kit folder first. Tell the person what the kit
   does before anything is written. As herdr's own `AGENTS.md` asks for shared mods, say which mods run
   programs (`exec`, `hc`) or read files outside their folder (the board, the vault; `agent-usage` reads Claude's local
   session files with Node.js; `file-editor` reads and saves the files opened in it). Also say that the hooks
   run at every Claude Code session start (and every prompt, with Agent_Comms on) and that with a vault a
   scheduled task runs every 5 minutes.
   Warn them about the temporary OpenCode/b.chat GPT Sol launcher, the unsafe Sonnet cache workaround, and the
   requirement to verify caching and instructions before pool pickup (README.md).
2. Run `python install.py --check`. Report what is missing with its download source; do not install software (or run
   `--get-backlog`) without the person's OK.
3. Ask the person for the config values (name, clients or projects, board folder, folder of their repos, worktree
   folder, vault folder or none, Agent_Comms folder or none; Python and Backlog.md you find yourself) and write them to a JSON file shaped like
   `config.example.json`. Then run `python install.py --config <that file>` (dry run) and show the person the
   list and the "Needs attention" summary.
4. Run `python install.py --config <that file> --apply` only after the person agrees (the dry run wrote no config, so
   `--apply` needs the file again; without it an agent has no tty and the run ends with exit 2). Never use `--replace-key` on your own: ask
   per key. Never move or delete a file the installer skipped: tell the person and let them decide.
5. Check the result as in *Done when* below.

## What the installer does

- herdr: copies the layout and the mods (`taskboard`, `transcript`, and from herdr-powertools `agent-usage` and
  `file-editor`, see `THIRD_PARTY.md`) to `~/.config/herdr-app/`, writes `local.json` from your config into the first two,
  adds the shortcuts (including the editor's, which count only inside it) to `keys.json`, then runs `herdr-app check` on each mod.
- Board: creates the board with `backlog init` and the eight statuses if the board folder has none (an
  existing board keeps its `config.yml`; missing statuses are reported), copies the tools to `<board>/tools/`
  and renders the role files to `<board>/manager/`. Writes a first `<board>/themes.json` (starter themes plus one per
  client or project); from then on the file is yours. Sets `BACKLOG_CWD` to the board if it is unset.
- Vault: a folder that is new or empty gets a starter vault (`board/templates/vault/`: Home, *How this vault works*,
  templates, a note per client or project). Those notes are yours: never updated, never removed. An existing vault only
  gets the mirror folder, written by the scheduled task.
- Claude Code: copies the hooks to `~/.claude/hooks/`, adds the hook
  entries and, if you have none, the status line of the Agent usage page to `~/.claude/settings.json`, and the board section to `~/.claude/CLAUDE.md` between
  `<!-- agent-board:start -->` and `<!-- agent-board:end -->`.
- Your answers go to `~/.agent-board/config.json`; what the kit wrote is recorded in
  `~/.agent-board/installed.json`.
- It never overwrites a file it did not write (or that you changed since): such a file is skipped and listed
  under "Needs attention". Running it again is safe; a second `--apply` changes nothing.

Exit codes: 0 done, 3 done but something needs attention, 1 error, 2 usage or config error. A template error
stops it before anything is written; a step that fails during `--apply` (e.g. `backlog init`) stops it there,
and a re-run after the fix finishes the job.

## Agent usage

A page with your Claude limits, a forecast and where the tokens went. Open it as a tab (`herdr-app do tab.new --name
"Agent usage" --mod agent-usage`; the board makes room for it while the tab is open) or as a dialog with `alt-shift-u`. It
reads local session files and asks no provider unless you switch that on in its settings. Its history is in
`~/.local/state/herdr-usage/`.

Claude Code gives its limits only to the status line command. The installer sets one if you have none. To keep your own
**and** get the limits, put yours behind `--` in `~/.claude/settings.json`:

```
node "<home>/.config/herdr-app/mods/agent-usage/claude-statusline.mjs" -- <your program> <its arguments>
```

## Card details and the web view

Every card on the task board has a **Details** button. It shows the card read-only inside herdr. **Edit in web view**
there opens it in Backlog.md's own web view
(`backlog browser`) in your default browser, at `http://127.0.0.1:<browser_port>/board/<TASK-n>` (config key
`browser_port`, default 6420). If the web view isn't running, the first click starts it in the board folder (a
herdr-core terminal without a pane, `hc read board-web-view` shows its output) and opens the page once it
answers; if the port is taken by another program, the board says so: set another `browser_port` and re-run
`install.py --apply`.

Use the web view for the description and the acceptance criteria only (edit text, tick, add or remove AC).
Status moves and assignees stay with the task board and `claim.py`, which keep the board's rules (claim lock,
review rounds, notes).

## Change a setting

Edit `~/.agent-board/config.json` (for example set `vault_dir` or `agent_comms_dir`, or back to `null`) and
run `python install.py --apply` again. Files of a feature you switch off are removed if you have not changed
them.

## Update

1. Get the new kit: `git pull` in the kit folder, or unzip the new zip over the old folder (or into a new one).
2. `python install.py` (dry run), then `python install.py --apply`.

Kit files you have not changed are replaced with the new version. A kit file you changed is skipped and
reported: compare it with the kit's version, then move yours away and re-run to take the kit's. Your board,
tasks and config stay as they are.

## Uninstall

```
python install.py --uninstall           (dry run: what would be removed)
python install.py --uninstall --apply
```

This removes the kit files that are unchanged, the kit's shortcuts (a key you gave the kit with
`--replace-key` gets your old binding back), the kit's hook entries and status line, the board section of `CLAUDE.md` and the
scheduled vault task. It keeps your vault, your board (tasks, themes and `config.yml`), `~/.agent-board/config.json`, files you
changed and `BACKLOG_CWD`; delete those yourself if you are done with the kit. Then remove the kit folder.

## Done when

- `python install.py --apply` ends with `Done` and every mod shows `check ... ok`.
- A second `python install.py --apply` reports `Done: 0 change(s) made.`
- In a new terminal, `backlog task list --plain` works without a path, and
  `backlog task create "Smoke test" -s "Ready for Agent"` puts a card in the *Ready for Agent* column.
- herdr-app shows the layout `board`; `ctrl-shift-j` flips the board between columns and Stories, `ctrl-shift-y`
  (or the strip's Answers / Terminal tabs) switches between the answers view and the terminals.
- A new Claude Code session in a terminal labelled `pickup=manager` starts with the manager's rules.

## Watch out

- Start herdr-app once before installing; without a `keys.json` the shortcuts are skipped.
- A mod, layout or hook of the same name that you already have is not replaced. Rename or move yours and
  re-run.
- An older board section in `CLAUDE.md` without the markers is not touched: the kit adds its own and tells
  you; delete the old one.
- `BACKLOG_CWD` set to another board is left as it is (reported).
- On macOS and Linux there is no scheduled task: the installer prints the cron line for the vault mirror and
  the `export BACKLOG_CWD=...` line for your shell profile.
- Testing an install without touching your profile: `python install.py --home <empty folder> --config
  <file> --apply`, with absolute paths inside that folder in the config.

## Making a zip to pass on

```
python build_zip.py
```

writes `dist/agent-board-kit-<date>-<commit>.zip` (`--version` names it yourself) with the kit's parts only:
no git data, worktrees, `local.json`, `config.json`, caches or backups. `--deny-words <file>` (one word per
line, kept outside the kit) stops the build if a file contains one of them, e.g. your own name or employer.
