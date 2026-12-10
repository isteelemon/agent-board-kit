"""Claim a task from the "ready" column for one agent, so two agents never take the same task.

    python -I <board_dir>/tools/claim.py                     claim the next ready task for this terminal's agent
    python -I <board_dir>/tools/claim.py --task TASK-5       claim that task
    python -I <board_dir>/tools/claim.py --agent t7          claim for another agent (the herdr board does this)
    python -I <board_dir>/tools/claim.py --release TASK-5    give a task back: ready column, no assignee
    python -I <board_dir>/tools/claim.py --peek              show what would be claimed, change nothing

The agent name defaults to the herdr terminal id ($HC_TERMINAL_ID, e.g. t10) and is stored as the assignee @t10.
Next task: sent-back tasks (label rework) first, then highest priority, then board order (ordinal), then lowest id
(sub-task ids by their numeric parts: TASK-13 < TASK-13.1 < TASK-13.2 < TASK-14).
Only tasks whose dependencies are done (isReady) and that nobody holds count. Story cards (label jira) are never
handed out, not even from the ready column; a story's own status does not block its sub-tasks. A lock file around
pick-and-edit makes the claim atomic.

Board, backlog exe and column names come from ~/.agent-board/config.json ($AGENT_BOARD_CONFIG overrides).
Exit codes: 0 claimed (prints the task), 3 nothing to claim, 2 not configured, 1 error.
Stdlib only, Python 3.12.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

DEFAULT_STATUSES = {"todo": "To Do", "ready": "Ready for Agent", "in_progress": "In Progress",
                    "agent_review": "Agent Review", "owner_review": None, "waiting": "Waiting", "done": "Done"}
PRIORITY = {"high": 0, "medium": 1, "low": 2}
STORY_LABEL = "jira"  # story cards imported from Jira (import_jira_csv.py): parents, never worked by an agent
STALE_LOCK_S = 60
WAIT_LOCK_S = 20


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


CFG = load_config()
BOARD = Path(CFG["board_dir"])
LOCK = BOARD / ".claims.lock"
READY = CFG["statuses"]["ready"]
WORKING = CFG["statuses"]["in_progress"]


def backlog_exe() -> str:
    configured = CFG.get("backlog_exe")
    if configured and Path(configured).is_file():
        return configured
    found = shutil.which("backlog")
    if found:
        return found
    sys.exit(f"claim: backlog CLI not found (backlog_exe in the config: {configured!r}, nor on PATH)")


def backlog(*args: str) -> str:
    env = dict(os.environ, BACKLOG_CWD=str(BOARD))
    r = subprocess.run([backlog_exe(), *args], cwd=BOARD, env=env, capture_output=True,
                       text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError(f"backlog {' '.join(args)}: {(r.stderr or r.stdout).strip()}")
    return r.stdout


def task_number(t: dict) -> tuple:
    """Numeric parts of the id for the tie-break: TASK-13 -> (13,), TASK-13.1 -> (13, 1). Unparsable ids last."""
    parts = str(t["id"]).split("-")[-1].split(".")
    return tuple(int(x) for x in parts) if all(x.isdigit() for x in parts) else (float("inf"),)


def is_story(t: dict) -> bool:
    return STORY_LABEL in [str(label).lower() for label in (t.get("labels") or [])]


def ready_tasks() -> list[dict]:
    tasks = json.loads(backlog("task", "list", "-s", READY, "--json")).get("tasks", [])
    free = [t for t in tasks if not t.get("archived") and t.get("isReady", True) and not t.get("assignees")
            and not is_story(t)]  # the parent's status is not looked at: a Waiting story never blocks a sub-task
    return sorted(free, key=lambda t: ("rework" not in (t.get("labels") or []),  # sent back from review: first
                                       PRIORITY.get((t.get("priority") or "").lower(), 3),
                                       t.get("ordinal") if t.get("ordinal") is not None else 1e12,
                                       task_number(t)))


class Lock:
    def __enter__(self):
        deadline = time.time() + WAIT_LOCK_S
        while True:
            try:
                fd = os.open(LOCK, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(fd, f"{os.getpid()} {datetime.now().isoformat(timespec='seconds')}".encode())
                os.close(fd)
                return self
            except FileExistsError:
                try:
                    if time.time() - LOCK.stat().st_mtime > STALE_LOCK_S:
                        LOCK.unlink(missing_ok=True)
                        continue
                except FileNotFoundError:
                    continue
                if time.time() > deadline:
                    sys.exit(f"claim: board is locked ({LOCK}); try again")
                time.sleep(0.3)

    def __exit__(self, *exc):
        LOCK.unlink(missing_ok=True)


def norm_id(task: str) -> str:
    task = task.strip().upper()
    return task if task.startswith("TASK-") else f"TASK-{task}"


def main() -> int:
    p = argparse.ArgumentParser(description=f"Claim a {READY} task")
    p.add_argument("--agent", default=os.environ.get("HC_TERMINAL_ID"), help="agent name (default: $HC_TERMINAL_ID)")
    p.add_argument("--task", help="claim this task instead of the next one")
    p.add_argument("--release", metavar="TASK", help=f"give the task back to {READY}")
    p.add_argument("--peek", action="store_true", help="show the next task, change nothing")
    a = p.parse_args()

    if a.peek:
        tasks = ready_tasks()
        print(f"{tasks[0]['id']} {tasks[0]['title']}" if tasks else "nothing ready")
        return 0 if tasks else 3

    if a.release:
        tid = norm_id(a.release)
        with Lock():
            backlog("task", "edit", tid, "-s", READY, "-a", "",
                    "--append-notes", f"Released back to {READY} by @{a.agent or 'unknown'} on {datetime.now():%Y-%m-%d %H:%M}.")
        print(f"{tid} is back in {READY}")
        return 0

    if not a.agent:
        print("claim: no agent name: pass --agent or run inside a herdr terminal ($HC_TERMINAL_ID)", file=sys.stderr)
        return 1
    agent = a.agent.lstrip("@")

    with Lock():
        tasks = ready_tasks()
        if a.task:
            tid = norm_id(a.task)
            pick = next((t for t in tasks if t["id"].upper() == tid), None)
            if not pick:
                print(f"claim: {tid} is not free in {READY} (taken, blocked by dependencies, a story card, or another status)", file=sys.stderr)
                return 3
        else:
            if not tasks:
                print(f"nothing in {READY}")
                return 3
            pick = tasks[0]
        backlog("task", "edit", pick["id"], "-s", WORKING, "-a", f"@{agent}",
                "--append-notes", f"Picked up by @{agent} (herdr terminal {agent}) on {datetime.now():%Y-%m-%d %H:%M}.")

    print(f"CLAIMED {pick['id']} for @{agent}\n")
    print(backlog("task", "view", pick["id"].lower(), "--plain"))
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # backlog's plain view uses ◒ and friends; cp1252 can't
    try:
        sys.exit(main())
    except RuntimeError as e:
        print(f"claim: {e}", file=sys.stderr)
        sys.exit(1)
