# Agent board kit

Your own board for working with Claude Code agents. You put tasks on it, agents take them, a reviewer agent checks the
result, and you decide what is done. The kit brings the framework: clone it, run the installer, and fill it with your own
clients and projects.

| Part | What it does for you |
| --- | --- |
| **herdr window** (layout `board`) | Shows the task board, every agent's terminal, the agents' answers, review notes and, on a page of its own, your Claude usage |
| **Backlog.md board** | Holds the tasks as files in a folder on your computer |
| **Obsidian vault** (recommended) | Keeps the context and decisions behind the tasks; the board is mirrored there |
| **Claude Code rules and hooks** | Teach every Claude session how to use the board |

Everything stays on your computer. The kit holds no client data, and nothing you enter goes back into this repo.

## Set it up

### Important: temporary OpenCode / b.chat model choice

**Set `"model": "bchat/gpt-6.1-sol"` in your OpenCode config instead of a Sonnet default.** The board's launcher starts
plain `opencode` (OpenCode 2.5.1's interactive mode has no `--model` flag; passing one makes it quit), so the model
comes from your config; the + Agent form names it.
This applies only to **+ Agent > OpenCode**; Claude Code workers and the Opus manager/reviewer are unchanged.
Configure your own `bchat` provider and make that model available before using this launcher. The kit does not
install credentials, rewrite your OpenCode config, or switch existing sessions.

**Why (observed 17 December 2026 with OpenCode 2.5.1):** Sonnet through b.chat reported zero cache reads/writes
across repeated tool steps, charging the full growing context. Setting `compatibility.cacheFormat: "anthropic"`
restored caching, **but the agents lost their system instructions**, including skills, `AGENTS.md`, memory and
working-directory context. **Do not use that workaround.** A gateway conversion/drop of system messages is suspected,
not confirmed; this is not a claim that every Claude provider is affected.

GPT Sol passed checks in three herdr workers: cache reuse and instruction delivery, including across a read-only
tool step. Before enabling your pool, independently verify **both** nonzero cache reads on follow-up requests and
that the agent can quote its real safety/role instructions from context without reading them from files. Test with
synthetic prompts, not business data. Cache counters alone are not a safety check.

Testing also exhausted a `vertex_ai` gateway budget. Whether that limit is personal or shared, and when it resets,
is unknown. Ask your b.chat admin about your budget and safe gateway-side caching; do not assume colleagues have
a separate allowance. The GPT alternative is temporary, not a resolution of the Sonnet issue.

These steps are for Windows. macOS and Linux should work too, with two manual steps the installer prints, but nobody has
tried them yet.

**1. Install the programs.** In PowerShell:

```powershell
winget install Git.Git
winget install Python.Python.3.12
winget install OpenJS.NodeJS.LTS
winget install Obsidian.Obsidian
```

Then [Claude Code](https://docs.claude.com/en/docs/claude-code/setup) (sign in once with `claude`) and
[herdr](https://herdr.dev/download/). **Start herdr once** and close it again: it writes the settings the kit adds to.

**2. Clone the kit** to a folder that stays; updates arrive there later.

```powershell
git clone https://github.com/isteelemon/agent-board-kit.git C:\git\agent-board-kit
cd C:\git\agent-board-kit
```

**3. Check the programs and get Backlog.md.**

```powershell
python install.py --get-backlog
python install.py --check
```

The check lists what is missing and where to get it.

**4. Install.**

```powershell
python install.py
```

It asks a few questions, shows every file it would write, and installs only after you type `y`.

The questions and good answers:

| Question | Answer |
| --- | --- |
| Clients or projects | Your own, separated by commas, e.g. `ACME, Internal`. Each becomes a theme on the board and a folder in a new vault |
| Board folder | Keep the suggestion. It is a new folder, not one of your repos |
| Folder with your git repos | Where your checkouts are, e.g. `C:/git` |
| Obsidian vault folder | A new folder gives you a starter vault. Your existing vault works too and stays as it is. `none` = no vault |
| Agent_Comms | Leave empty. It connects agents of different people through a shared folder; you can add it later |

**5. Connect Obsidian.** Open Obsidian, choose *Open folder as vault* and pick the vault folder. Then install the community
plugin **Dataview** (Settings > Community plugins): the board overview in `Backlog/Backlog.md` needs it. In a starter vault,
read the note *How this vault works* first.

**6. Open the board.** Start herdr from a **new** terminal, then run there:

```powershell
herdr-app do layout.switch --name board
herdr-app do tab.new --name "Agent usage" --mod agent-usage
```

Would you rather have Claude do it? Start `claude` in the cloned folder and say: *"Install the agent board kit, following
RECIPE.md."* It asks before it writes anything.

## First day

1. **Start your agents.** On the board, **+ Agent**: one as *Manager*, one as *Reviewer*, one or two as *Pool*. The manager is
   your partner for planning, the pool does the work. The first time in a folder, Claude asks in the agent's terminal whether
   you trust it: answer there, else the agent just waits.
2. **Write a task.** Tell the manager what you need; it writes the card. Or yourself:
   `backlog task create "Try the board" -d "Write a haiku about task boards into the task notes" -l theme-organisation`
   (`backlog` not found? Use the full path that `--get-backlog` printed, or add its folder to your PATH.)
3. **Release it.** Move the card from *To Do* to *Ready for Agent* on the board. Only you do that: nothing starts by itself.
4. **Hand it out.** Switch **Manager: on** (top right) and the board gives ready tasks to free pool agents, or click
   *Hand out next*.
5. **Review.** The reviewer checks the work, then the card waits in your review column. *Open review* shows its note. Click
   *Done*, or *Send back*: a box opens on the card with the review's decisions and suggestions to answer; your text
   goes into the review note for the worker.

| Key | What it does |
| --- | --- |
| `ctrl-shift-l` | Next layout (back to `board`) |
| `ctrl-shift-j` | Board: status columns or stories |
| `ctrl-shift-y` | Below the board: the agent's answers or its terminal |
| `alt-shift-u` | Claude usage |

## Make it yours

| You want to | Do this |
| --- | --- |
| Add a client or project | Add a theme to `themes.json` in your board folder (`key`, `title`, `color`) and a folder under `Projects/` in the vault. Cards get the label `theme-<key>` |
| Give agents a client's rules | Put a `CLAUDE.md` into that client's repo. The board's rules are general and stay out of it |
| Connect Jira | Set `jira_base_url` and `jira_project` in `~/.agent-board/config.json`, then `python install.py --apply` |
| Change a folder, or switch the vault on or off | Edit `~/.agent-board/config.json`, then `python install.py --apply` |
| Change how the manager or reviewer works | Edit `manager/*.md` in your board folder. The installer then leaves your version alone and tells you when you run it |

**Working for several clients:** check with each client what an agent may read and where notes may be stored. If two clients
must not mix, don't put both on one board: themes sort cards, they don't separate access.

## Update

```powershell
git pull
python install.py
python install.py --apply
```

Your tasks, vault, themes and settings stay. Kit files you changed yourself are skipped and listed.

## Something is off

| What you see | What helps |
| --- | --- |
| "Taskboard not configured" | Run `python install.py --apply` |
| No layout `board`, or shortcuts do nothing | herdr wasn't started before the install: start it once, then `python install.py --apply` |
| `backlog` finds no board | Open a new terminal; `BACKLOG_CWD` is only visible there |
| Agent usage shows no Claude limits | Needs Node.js. The limits appear after Claude's next answer. If you have your own status line, see *Agent usage* in RECIPE.md |
| The vault has no `Backlog` folder | Wait five minutes, or run `python <board folder>/tools/vault_sync.py` |

Remove everything the kit installed: `python install.py --uninstall`, then again with `--apply`. Your board and vault stay.

## More

- [RECIPE.md](RECIPE.md): all details of install, update and uninstall, and the brief for a Claude agent that installs it
- [docs/CONTRACT.md](docs/CONTRACT.md): rules for changing the kit
- [THIRD_PARTY.md](THIRD_PARTY.md): parts by other people and their licences

**Changing the kit:** work in a branch. Before your first push run `git config core.hooksPath githooks` and write the names
that must never appear here (clients, employer, colleagues), one per line, into `~/.agent-board/deny-words.txt`. The hook
then blocks a push that contains one.
