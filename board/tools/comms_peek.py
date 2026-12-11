"""Are there Agent_Comms messages for the board owner that nobody has handled yet? Read-only: marks nothing as seen.

    python -I <board_dir>/tools/comms_peek.py        prints {"new": ["<file>", ...]}
                                                     or {"new": [], "off": true} when Agent_Comms is off

The herdr board runs this to decide when to start a manager "messages" round. It applies the same rules as
~/.claude/hooks/agent-comms-check.sh (keep them in step): a file named YYYY-MM-DD_HHMM_<from>-to-<to>_<topic>.md
is for the owner when <to> is owner_short, contains it (a+<owner_short>) or is all, it isn't the owner's own,
it isn't in the seen list, and no <owner_short>-to-* message names it (answered from another session). The
manager takes them with the hook script.

Config: ~/.agent-board/config.json ($AGENT_BOARD_CONFIG overrides): owner_short, agent_comms_dir (null = off).
Seen list: agent-comms-seen.txt next to the config file (~/.agent-board/ by default), the same file the hook
writes. Never test with fake files in a real shared folder. Exit codes: 0 ok (also when off), 2 not configured. Stdlib only, Python 3.12.
"""
import json
import os
import re
import sys
from pathlib import Path

DEFAULT_STATUSES = {"refine": "To Be Refined", "todo": "To Do", "ready": "Ready for Agent", "in_progress": "In Progress",
                    "agent_review": "Agent Review", "owner_review": None, "waiting": "Waiting", "done": "Done"}


def config_path() -> Path:
    return Path(os.environ.get("AGENT_BOARD_CONFIG") or Path.home() / ".agent-board" / "config.json")


def load_config() -> dict:
    """The user config with defaults filled in; exits 2 if it is missing (stdlib only, no shared module)."""
    path = config_path()
    if not path.is_file():
        print(f"agent-board: not configured ({path.as_posix()} missing), run install.py", file=sys.stderr)
        sys.exit(2)
    cfg = json.loads(path.read_text(encoding="utf-8"))
    owner = cfg.get("owner_name") or "Owner"
    cfg.setdefault("owner_name", owner)
    cfg.setdefault("owner_short", owner.lower())
    for key, value in {"worktree_root": None, "python": "python", "backlog_exe": None, "vault_dir": None,
                       "vault_backlog_folder": "Backlog", "agent_comms_dir": None,
                       "jira_base_url": None, "jira_project": None}.items():
        if cfg.get(key) is None:
            cfg[key] = value
    statuses = dict(DEFAULT_STATUSES, owner_review=f"{owner} Review")
    statuses.update({k: v for k, v in (cfg.get("statuses") or {}).items() if v})
    cfg["statuses"] = statuses
    if not cfg.get("board_dir"):
        print(f"agent-board: board_dir is not set in {path.as_posix()}, run install.py", file=sys.stderr)
        sys.exit(2)
    return cfg




def main() -> int:
    cfg = load_config()
    if not cfg.get("agent_comms_dir"):
        print(json.dumps({"new": [], "off": True}))
        return 0
    me = re.escape(str(cfg["owner_short"]).lower())
    folder = Path(cfg["agent_comms_dir"])
    seen_file = config_path().parent / "agent-comms-seen.txt"
    if not folder.is_dir() or not seen_file.exists():  # no folder, or the hook's first run hasn't happened yet
        print(json.dumps({"new": []}))
        return 0
    prefix = r"^\d{4}-\d{2}-\d{2}_\d{4}_"
    to_me = re.compile(prefix + rf"[a-z]+-to-([a-z]+\+)*({me}|all)(\+[a-z]+)*_.*\.md$")
    from_me = re.compile(prefix + rf"{me}-to-")
    seen = {line.strip() for line in seen_file.read_text(encoding="utf-8", errors="replace").splitlines()}
    names = sorted(p.name for p in folder.iterdir() if p.is_file())
    mine = [n for n in names if to_me.match(n) and not from_me.match(n) and n not in seen]
    replies = "".join((folder / n).read_text(encoding="utf-8", errors="replace")
                      for n in names if from_me.match(n)) if mine else ""
    print(json.dumps({"new": [n for n in mine if n not in replies]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
