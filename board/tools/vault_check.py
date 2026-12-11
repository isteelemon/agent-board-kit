"""Did the agent that worked a task document it in the vault? The reviewer runs this in every review.

    python -I <board_dir>/tools/vault_check.py TASK-7

Agents end their work with a line in the task notes (or final summary):
    Vault: [[Note A]], [[Some decision]]
    Vault: none - <why nothing was worth writing>

PASS    at least one linked note exists and was changed since the task was first picked up
EXEMPT  "Vault: none - <reason>" (the reviewer judges the reason), or no vault configured
FAIL    no Vault line, or no linked note changed since pickup (unresolved links are listed)

It also lists vault notes changed since pickup that the task does not link, as a hint (other agents write
to the vault too, so these are not proof). The board mirror and reviews (<vault_backlog_folder>), templates
folders and dot folders never count. The last line before RESULT names where the review note goes:
<vault_dir>/<vault_backlog_folder>/Reviews/, or <board_dir>/reviews/ without a vault.

Config: ~/.agent-board/config.json ($AGENT_BOARD_CONFIG overrides): board_dir, backlog_exe, vault_dir,
vault_backlog_folder. Exit codes: 0 PASS or EXEMPT, 2 FAIL or not configured, 1 error. Stdlib only, Python 3.12.
"""
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime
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




SKIP_NAMES = {"_templates", "templates"}
PICKUP = re.compile(r"Picked up by @\S+ .*? on (\d{4}-\d{2}-\d{2} \d{2}:\d{2})")
LINK = re.compile(r"\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]")


def backlog_json(cfg: dict, task: str) -> dict:
    board = Path(cfg["board_dir"])
    exe = cfg.get("backlog_exe")
    if not (exe and Path(exe).is_file()):
        exe = shutil.which("backlog")
    if not exe:
        raise RuntimeError(f"backlog CLI not found (backlog_exe in the config: {cfg.get('backlog_exe')!r}, nor on PATH)")
    r = subprocess.run([exe, "task", "view", task, "--json"], cwd=board, env=dict(os.environ, BACKLOG_CWD=str(board)),
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout).strip())
    return json.loads(r.stdout)["task"]


def norm_id(task: str) -> str:
    task = task.strip().upper()
    return task if task.startswith("TASK-") else f"TASK-{task}"


def vault_notes(vault: Path, mirror: Path) -> dict[str, Path]:
    notes = {}
    for root, dirs, files in os.walk(vault):
        here = Path(root)
        dirs[:] = [d for d in dirs if not d.startswith(".") and d.lower() not in SKIP_NAMES
                   and (here / d).resolve() != mirror]
        for f in files:
            if f.endswith(".md"):
                notes.setdefault(f[:-3].lower(), here / f)
    return notes


def main(task_arg: str) -> int:
    cfg = load_config()
    if not cfg.get("vault_dir"):
        tid = norm_id(task_arg)
        print(f"{tid}: no vault configured (vault_dir is null), so no Vault line is required")
        print(f"review note: {(Path(cfg['board_dir']) / 'reviews' / f'{tid} review.md').as_posix()}")
        print("RESULT: EXEMPT")
        return 0
    vault = Path(cfg["vault_dir"])
    if not vault.is_dir():
        raise RuntimeError(f"vault_dir {vault.as_posix()} does not exist")
    mirror = (vault / cfg["vault_backlog_folder"]).resolve()

    t = backlog_json(cfg, task_arg)
    text = "\n".join(str(t.get(k) or "") for k in ("implementationNotes", "finalSummary"))
    picks = PICKUP.findall(text)
    since = datetime.strptime(picks[0], "%Y-%m-%d %H:%M") if picks else \
        datetime.fromisoformat(str(t.get("createdAt")).replace("Z", "+00:00")).astimezone().replace(tzinfo=None)
    lines = [m.group(0).strip() for m in re.finditer(r"\**Vault\**\s*:.*", text)]  # "Vault: ..." to the end of its line
    print(f"{t['id']}: {t['title']}\nfirst pickup: {since:%Y-%m-%d %H:%M}")
    notes = vault_notes(vault, mirror)
    since_ts = since.timestamp()

    changed = sorted(((p.stat().st_mtime, p) for p in notes.values() if p.stat().st_mtime >= since_ts), reverse=True)
    linked_all = {m.strip().lower() for m in LINK.findall(text + "\n" + str(t.get("description") or ""))}

    result = "FAIL"
    if not lines:
        print("no 'Vault:' line in the notes or final summary")
    else:
        last = lines[-1]
        print(f"vault line: {last}")
        links = [m.strip() for m in LINK.findall(last)]
        if not links and re.search(r"Vault\**\s*:\s*none\b", last, re.I):
            result = "EXEMPT"
        for name in links:
            p = notes.get(name.lower())
            if not p:
                print(f"  ✗ [[{name}]]: no such note in the vault")
                continue
            fresh = p.stat().st_mtime >= since_ts
            when = datetime.fromtimestamp(p.stat().st_mtime).strftime("%Y-%m-%d %H:%M")
            print(f"  {'✓' if fresh else '✗'} [[{name}]]: {p.relative_to(vault).as_posix()} changed {when}"
                  f"{'' if fresh else ' (before pickup)'}")
            if fresh:
                result = "PASS"

    hints = [p for _, p in changed if p.stem.lower() not in linked_all][:8]
    if hints:
        print("changed in the vault since pickup, not linked by this task (may be other agents' work):")
        for p in hints:
            print(f"  - {p.relative_to(vault).as_posix()}")
    print(f"review note: {(mirror / 'Reviews' / f'{t['id']} review.md').as_posix()}")
    print(f"RESULT: {result}")
    return 0 if result in ("PASS", "EXEMPT") else 2


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    try:
        sys.exit(main(sys.argv[1]))
    except Exception as e:  # noqa: BLE001 - one line for the reviewer, not a traceback
        print(f"vault_check: {e}", file=sys.stderr)
        sys.exit(1)
