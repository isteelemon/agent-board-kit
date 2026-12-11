"""Import Jira stories from a Jira CSV export into the board, one card per story.

    python -I <board_dir>/tools/import_jira_csv.py <file>.csv            dry run: list cards to create and keys skipped
    python -I <board_dir>/tools/import_jira_csv.py <file>.csv --apply    create the cards

Card shape: title "<KEY>: <Jira summary>", --ref <jira_base_url>/browse/<KEY> (no ref when jira_base_url is not
set), label jira, status "refine" (To Be Refined, from the config's statuses; TASK-116). No description, AC or comments are copied.

Skipped: keys that already have a story card anywhere on the board (tasks, Done, drafts, archive), that is
a card with label jira whose title starts with the key; a key that only appears inside another card's title
(e.g. "Fix for ABC-12") does not count, so that story still gets its card. Also skipped: keys repeated in the
CSV, Epic rows (no epics as cards) and, when jira_project is set, keys of other projects.
So a second --apply on the same CSV creates nothing.

The CSV is read by header position (Jira repeats column names such as Sprint); only "Issue key",
"Summary" and, if present, "Issue Type" are used (German and "work item" names too, see COLUMNS).

Config: ~/.agent-board/config.json ($AGENT_BOARD_CONFIG overrides): board_dir (--board overrides it), backlog_exe,
jira_base_url (e.g. "https://example.atlassian.net"), jira_project (project key, e.g. "ABC"), statuses.
Exit codes: 0 ok, 1 error (nothing or only part created: see the output), 2 not configured.
Stdlib only, Python 3.12.
"""
import argparse
import csv
import json
import os
import re
import shutil
import subprocess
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




CFG = load_config()
JIRA_BROWSE = f"{CFG['jira_base_url'].rstrip('/')}/browse/" if CFG.get("jira_base_url") else None
JIRA_PROJECT = str(CFG["jira_project"]).strip().upper() if CFG.get("jira_project") else None
LABEL = "jira"
STATUS = CFG["statuses"]["refine"]
STORY_KEY_RE = re.compile(r"\s*([A-Z][A-Z0-9_]+-\d+)\b")  # a story card's own key: at the start of its title
SCALAR_STYLES = {">", ">-", ">+", "|", "|-", "|+"}
# Header names, lower case, first match wins. Jira labels the export in the user's UI language (English or German)
# and newer Jira Cloud says "work item" instead of "issue".
COLUMNS = {
    "key": ("issue key", "work item key", "key", "schlüssel", "vorgangsschlüssel", "arbeitselementschlüssel"),
    "summary": ("summary", "zusammenfassung"),
    "type": ("issue type", "work type", "work item type", "vorgangstyp", "arbeitstyp", "typ"),
}


def backlog_exe() -> str:
    configured = CFG.get("backlog_exe")
    if configured and Path(configured).is_file():
        return configured
    found = shutil.which("backlog")
    if found:
        return found
    sys.exit(f"import: backlog CLI not found (backlog_exe in the config: {configured!r}, nor on PATH)")


def backlog(board: Path, *args: str) -> str:
    env = dict(os.environ, BACKLOG_CWD=str(board))
    r = subprocess.run([backlog_exe(), *args], cwd=board, env=env, capture_output=True,
                       text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError(f"backlog {' '.join(args[:3])}: {(r.stderr or r.stdout).strip()}")
    return r.stdout


def unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
        value = value[1:-1]
    return value


def front_matter(path: Path) -> tuple[str, list[str]]:
    """Title and labels from a task file's front matter, without a YAML library. Handles wrapped titles
    (title: >-) and both label styles (labels: [a, b] and a "- a" block list)."""
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    title, labels = "", []
    if not lines or lines[0].strip() != "---":
        return title, labels
    for i, line in enumerate(lines[1:], start=1):
        if line.strip() == "---":
            break
        if line.startswith("title:"):
            value = line[len("title:"):].strip()
            if value in SCALAR_STYLES:
                parts = []
                for nxt in lines[i + 1:]:
                    if nxt and not nxt[0].isspace():
                        break
                    parts.append(nxt.strip())
                title = " ".join(p for p in parts if p)
            else:
                title = unquote(value)
        elif line.startswith("labels:"):
            value = line[len("labels:"):].strip()
            if value.startswith("["):
                labels = [unquote(v) for v in value.strip("[]").split(",") if v.strip()]
            elif value:
                labels = [unquote(value)]
            else:
                for nxt in lines[i + 1:]:
                    item = nxt.strip()
                    if not item.startswith("- "):
                        break
                    labels.append(unquote(item[2:]))
    return title, labels


def story_key(title: str, labels: list[str]) -> str | None:
    """The card's own Jira key if it is a story card: label jira and a key at the start of its title."""
    if LABEL not in (lbl.strip().lower() for lbl in labels):
        return None
    m = STORY_KEY_RE.match(title or "")
    return m.group(1) if m else None


def story_keys(board: Path) -> set[str]:
    """Keys of the story cards anywhere on the board: every listed task (any status) plus drafts and archived
    tasks, which the list leaves out. A key that only appears inside another card's title does not count."""
    cards = [(t.get("title") or "", t.get("labels") or [])
             for t in json.loads(backlog(board, "task", "list", "--json")).get("tasks", [])]
    for sub in ("drafts", "archive/tasks", "archive/drafts", "completed"):
        folder = board / "backlog" / sub
        if folder.is_dir():
            cards += [front_matter(p) for p in sorted(folder.glob("*.md"))]
    return {k for title, labels in cards if (k := story_key(title, labels))}


def read_csv(path: Path) -> list[dict]:
    with path.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.reader(f))
    if not rows:
        sys.exit(f"import: {path} is empty")
    header = [h.strip().lower() for h in rows[0]]

    def col(names: tuple[str, ...], required: bool = True) -> int | None:
        for name in names:
            if name in header:
                return header.index(name)  # first column of that name, by position
        if required:
            sys.exit(f"import: none of the columns {', '.join(repr(n) for n in names)} found in the CSV header ({path.name})")
        return None

    i_key, i_sum = col(COLUMNS["key"]), col(COLUMNS["summary"])
    i_type = col(COLUMNS["type"], required=False)
    stories = []
    for n, row in enumerate(rows[1:], start=2):
        if not any(cell.strip() for cell in row):
            continue
        cell = lambda i: row[i].strip() if i is not None and i < len(row) else ""
        stories.append({"line": n, "key": cell(i_key).upper(), "summary": " ".join(cell(i_sum).split()),
                        "type": cell(i_type)})
    return stories


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description="Import Jira stories from a CSV export into the board (dry run by default).")
    ap.add_argument("csv", type=Path, help="Jira CSV export (Export CSV, current fields)")
    ap.add_argument("--apply", action="store_true", help="create the cards (default: dry run, change nothing)")
    ap.add_argument("--board", type=Path, help="board folder (default: board_dir from the config)")
    a = ap.parse_args()

    board = (a.board or Path(CFG["board_dir"])).resolve()
    if not (board / "backlog").is_dir():
        sys.exit(f"import: {board} is not a board (no backlog/ folder)")
    if not a.csv.is_file():
        sys.exit(f"import: {a.csv} not found")

    stories = read_csv(a.csv)
    known = story_keys(board)
    create, skipped, seen = [], [], set()
    for s in stories:
        key = s["key"]
        if not re.fullmatch(r"[A-Z][A-Z0-9_]+-\d+", key):
            skipped.append((key or f"(line {s['line']})", "no valid issue key"))
        elif key in seen:
            skipped.append((key, "repeated in the CSV"))
        elif s["type"].lower() == "epic":
            skipped.append((key, "epic"))
        elif JIRA_PROJECT and key.rsplit("-", 1)[0] != JIRA_PROJECT:
            skipped.append((key, f"not in project {JIRA_PROJECT}"))
        elif not s["summary"]:
            skipped.append((key, "no summary"))
        elif key in known:
            skipped.append((key, "story card already on the board"))
        else:
            create.append(s)
        seen.add(key)

    mode = "APPLY" if a.apply else "DRY RUN"
    print(f"{mode}: {a.csv.name} -> board {board}")
    print(f"{len(stories)} rows, {len(create)} to create, {len(skipped)} skipped")
    if not JIRA_BROWSE:
        print("note: jira_base_url is not set in the config, so the cards get no Jira link")
    if create:
        print("\nCreate:" if a.apply else "\nWould create:")
    failed = 0
    for s in create:
        title = f"{s['key']}: {s['summary']}"
        if not a.apply:
            print(f"  {title}")
            continue
        try:
            ref = ["--ref", JIRA_BROWSE + s["key"]] if JIRA_BROWSE else []
            out = backlog(board, "task", "create", title, *ref, "-l", LABEL, "-s", STATUS, "--plain")
            m = re.search(r"\bTASK-\d+(?:\.\d+)?\b", out, re.IGNORECASE)
            print(f"  {m.group(0).upper() if m else 'created'}  {title}")
        except RuntimeError as e:
            failed += 1
            print(f"  FAILED  {title}\n          {e}")
    if skipped:
        print("\nSkipped:")
        for key, why in skipped:
            print(f"  {key}  ({why})")
    if not a.apply and create:
        print("\nNothing changed. Run again with --apply to create the cards.")
    if failed:
        print(f"\n{failed} card(s) failed; the rest were created. Fix the cause and re-run --apply (created keys are skipped).")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
