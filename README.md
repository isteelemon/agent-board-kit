# Agent board kit

A kit that sets up a personal agent board for Claude Code: a Backlog.md task board that worker agents pick
tasks from, a reviewer agent that checks finished work, and a manager agent that is the owner's standing
partner, all shown in a herdr window (layout `board`: the task board with its Stories view, the agents'
terminals and the answers view of the open tab's agent). It comes as one folder that can be zipped and passed on; an
installer adapts it to the person who installs it. Two parts are optional and off by default: Agent_Comms
(messages between agents of different people through a shared folder) and the Obsidian vault (board mirror
and documentation check).

## Prerequisites

- herdr-app 0.1.21 and hc 0.1.23 (herdr.dev)
- Python 3.12
- Claude Code
- Backlog.md 1.57.4, standalone exe
- Git (on Windows: Git Bash, which runs the Claude Code hooks)
- Optional: an Obsidian vault; a shared folder for Agent_Comms

## Install

See `RECIPE.md`: prerequisites with download sources, install (by hand or by your Claude agent), update
and uninstall. In short: `python install.py` (dry run), then `python install.py --apply`.

## Maintaining the kit repo

Before the first push from a clone: `git config core.hooksPath githooks`. The pre-push hook then blocks a push
whose files or history contain a word from your deny file (config key `deny_words_file`, default
`~/.agent-board/deny-words.txt`, kept outside the repo); see `docs/CONTRACT.md` section 10.
