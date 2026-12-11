"""Mirror the Backlog.md board into the Obsidian vault.

One-way: board -> vault. Run it any time; it is idempotent and only writes files whose
content changed. install.py sets up a scheduled task that runs it every few minutes
(only when a vault is configured).

    python -I <board_dir>/tools/vault_sync.py

Writes into <vault_dir>/<vault_backlog_folder>/:
  Tasks/<TASK-n> <title>.md   one mirrored note per task (overwritten, except the
                              "## Vault notes" section, which is kept)
  Backlog Log.md              every status change ever seen, newest first (generated)
  Stories.md                  the board grouped by Jira story, plus "No story" (generated);
                              an archived story card keeps no section here, its members still
                              link it (Tasks/ notes, frontmatter story:)
  Backlog.md                  dataview index; created once, never overwritten

Stories: a card with label `jira` is a story card; its key is the KEY-nnnn at the start of its
title. A card belongs to a story if its parent (Backlog.md sub-task) is a story card, otherwise
if its title contains a story card's key on word boundaries (first match in the title wins). A
story card belongs to no story. Story notes list their tasks with status; member notes link
their story (frontmatter `story:` and the meta line). Same rule as the taskboard's Stories view.

Themes (<board_dir>/themes.json, rule in themes.js and its twin here): every task note gets `theme:` in the
frontmatter and a **Theme** entry in the meta line ("no Jira" marks stories-theme cards without story or Jira key);
Stories.md lists its "No story" cards in theme order.

Status history lives in <board_dir>/.vault-sync/state.json, so the vault notes can
be regenerated from scratch at any time.

Config: ~/.agent-board/config.json ($AGENT_BOARD_CONFIG overrides): board_dir, backlog_exe,
vault_dir (null = no vault: prints a notice and exits 0), vault_backlog_folder, statuses.
Exit codes: 0 ok or no vault, 2 not configured, 1 sync failed (see <board_dir>/.vault-sync/sync.log).
Stdlib only, Python 3.12.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import traceback
from pathlib import Path

DEFAULT_STATUSES = {"todo": "To Do", "ready": "Ready for Agent", "in_progress": "In Progress",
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
ROOT = Path(CFG["board_dir"])
BACKLOG_DIR = ROOT / "backlog"
STATE_FILE = ROOT / ".vault-sync" / "state.json"
LOG_FILE = ROOT / ".vault-sync" / "sync.log"
DONE = CFG["statuses"]["done"]
WAITING = CFG["statuses"]["waiting"]
VAULT_ROOT = Path(CFG["vault_dir"]) if CFG.get("vault_dir") else None
MIRROR_FOLDER = str(CFG["vault_backlog_folder"]).replace("\\", "/").strip("/")
OUT = VAULT_ROOT / MIRROR_FOLDER if VAULT_ROOT else None
TASK_OUT = OUT / "Tasks" if OUT else None

PRESERVE_HEADING = "## Vault notes"
PRESERVE_PLACEHOLDER = "_Anything written under this heading survives the sync._"
TASK_DIRS = [BACKLOG_DIR / "tasks", BACKLOG_DIR / "completed", BACKLOG_DIR / "archive" / "tasks"]
BAD_FILENAME_CHARS = re.compile(r'[\\/:*?"<>|#^\[\]]')
STORY_LABEL = "jira"
# ASCII word boundaries, so Python matches exactly what JavaScript's \b matches in the taskboard mod
STORY_KEY_AT_START = re.compile(r"^\s*([A-Z][A-Z0-9_]*-\d+)\b", re.ASCII)


# --------------------------------------------------------------------------- helpers

def now() -> dt.datetime:
    return dt.datetime.now().replace(second=0, microsecond=0)


def log(msg: str) -> None:
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    line = f"{dt.datetime.now():%Y-%m-%d %H:%M:%S} {msg}\n"
    with LOG_FILE.open("a", encoding="utf-8") as fh:
        fh.write(line)
    # keep the log small
    if LOG_FILE.stat().st_size > 200_000:
        tail = LOG_FILE.read_text(encoding="utf-8").splitlines()[-500:]
        LOG_FILE.write_text("\n".join(tail) + "\n", encoding="utf-8")


def write_if_changed(path: Path, content: str) -> bool:
    data = content.encode("utf-8")  # LF only, like the rest of the vault
    if path.exists() and path.read_bytes() == data:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)
    return True


def note_name(task_id: str, title: str) -> str:
    clean = BAD_FILENAME_CHARS.sub(" ", title)
    clean = re.sub(r"\s+", " ", clean).strip().rstrip(".")
    return f"{task_id} {clean}"[:120].rstrip()


def iso_to_local(value: str | None) -> dt.datetime | None:
    if not value:
        return None
    try:
        parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is not None:
        parsed = parsed.astimezone().replace(tzinfo=None)
    return parsed.replace(second=0, microsecond=0)


def yaml_str(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


# --------------------------------------------------------------------------- board access

def backlog_exe() -> str:
    configured = CFG.get("backlog_exe")
    if configured and Path(configured).is_file():
        return configured
    found = shutil.which("backlog")
    if found:
        return found
    raise RuntimeError(f"backlog CLI not found (backlog_exe in the config: {configured!r}, nor on PATH)")


def load_tasks() -> list[dict]:
    env = dict(os.environ, BACKLOG_CWD=str(ROOT))
    result = subprocess.run(
        [backlog_exe(), "task", "list", "--json"],
        cwd=ROOT, env=env, capture_output=True, text=True, encoding="utf-8",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=120,
    )
    if result.returncode != 0:
        raise RuntimeError(f"backlog task list failed: {result.stderr.strip()}")
    payload = json.loads(result.stdout)
    return payload.get("tasks", [])


def find_task_file(task_id: str) -> Path | None:
    prefix = task_id.lower() + " - "
    for folder in TASK_DIRS:
        if folder.is_dir():
            for f in folder.glob("*.md"):
                if f.name.lower().startswith(prefix):
                    return f
    return None


def task_body(path: Path | None) -> str:
    if path is None or not path.exists():
        return ""
    text = path.read_text(encoding="utf-8").replace("\r\n", "\n")
    if text.startswith("---\n"):
        end = text.find("\n---\n", 4)
        if end != -1:
            text = text[end + 5:]
    lines = []
    for line in text.split("\n"):
        if re.fullmatch(r"\s*<!--.*?-->\s*", line):
            continue
        # Checkboxes would be picked up by the Tasks plugin and flood "Open Topics";
        # the board owns these, so render them as plain glyphs.
        m = re.match(r"^(\s*)[-*] \[( |x|X)\] (?:#\d+ )?(.*)$", line)
        if m:
            glyph = "☐" if m.group(2) == " " else "☑"
            line = f"{m.group(1)}- {glyph} {m.group(3)}"
        lines.append(line)
    body = "\n".join(lines).strip()
    body = re.sub(r"\n{3,}", "\n\n", body)
    # task headings become level 3 so they sit under the note's own structure
    body = re.sub(r"(?m)^## ", "### ", body)
    return body


def read_file_status(path: Path | None) -> str | None:
    if path is None:
        return None
    m = re.search(r"(?m)^status:\s*['\"]?(.+?)['\"]?\s*$", path.read_text(encoding="utf-8"))
    return m.group(1) if m else None


# --------------------------------------------------------------------------- stories

def id_sort_key(task_id: str) -> tuple[int, ...]:
    """TASK-13 < TASK-13.1 < TASK-13.2 < TASK-14 (numeric parts, not text)."""
    return tuple(int(n) for n in re.findall(r"\d+", task_id))


def story_key(t: dict) -> str | None:
    m = STORY_KEY_AT_START.match(t.get("title") or "")
    return m.group(1) if m else None


def is_story(t: dict) -> bool:
    return STORY_LABEL in (str(label).lower() for label in t.get("labels") or [])  # as claim.py and the import


def story_groups(tasks: dict[str, dict]) -> dict[str, tuple[str, str]]:
    """Grouping rule of the spec (point 2), the one place for it in Python.

    tasks: card id -> card (Backlog.md JSON: title, labels, parentTaskId).
    Returns card id -> (story card id, "sub-task" | "title key") for every card that belongs to a
    story; story cards and cards without a story are absent. If two story cards carry the same
    key, the lower ID owns it.
    """
    stories = {tid for tid, t in tasks.items() if is_story(t)}
    owner: dict[str, str] = {}
    for tid in sorted(stories, key=id_sort_key):
        key = story_key(tasks[tid])
        if key:
            owner.setdefault(key, tid)
    # one alternation, longest key first; \b on both sides keeps ABC-44 out of ABC-4400
    pattern = (re.compile(r"\b(" + "|".join(re.escape(k) for k in sorted(owner, key=len, reverse=True))
                          + r")\b", re.ASCII) if owner else None)
    groups: dict[str, tuple[str, str]] = {}
    for tid, t in tasks.items():
        if tid in stories:
            continue
        parent = t.get("parentTaskId")
        if parent in stories:
            groups[tid] = (parent, "sub-task")
        elif pattern and (m := pattern.search(t.get("title") or "")):
            groups[tid] = (owner[m.group(1)], "title key")
    return groups


# --------------------------------------------------------------------------- themes
# Python twin of herdr/mods/taskboard/themes.js (TASK-80); both pass tests/theme-cases.json. Keep them in step.
THEME_PREFIX = "theme-"
JIRA_KEY = re.compile(r"\b[A-Z][A-Z0-9_]*-[0-9]+\b", re.ASCII)


def load_themes(board: Path) -> list[dict]:
    """<board_dir>/themes.json -> [{key, title, stories}] top to bottom; missing or broken file = no themes."""
    try:
        data = json.loads((board / "themes.json").read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return []
    themes, seen = [], set()
    for t in data.get("themes") or [] if isinstance(data, dict) else []:
        key = t.get("key").strip().lower() if isinstance(t, dict) and isinstance(t.get("key"), str) else ""
        if not key or key in seen:
            continue
        seen.add(key)
        title = t.get("title")
        themes.append({"key": key, "title": title.strip() if isinstance(title, str) and title.strip() else key,
                       "stories": t.get("stories") is True})
    return themes


def theme_of(t: dict, themes: list[dict], groups: dict) -> str | None:
    """The theme key of a card, or None (Unsorted). groups: story_groups(...)."""
    labels = {str(label).lower() for label in t.get("labels") or []}
    for th in themes:
        if THEME_PREFIX + th["key"] in labels:
            return th["key"]
    if is_story(t) or t.get("id") in groups:
        return next((th["key"] for th in themes if th["stories"]), None)
    return None


def no_jira(t: dict, themes: list[dict], groups: dict) -> bool:
    """A card in a stories theme that is no story card, in no story and has no Jira key in its title."""
    key = theme_of(t, themes, groups)
    th = next((x for x in themes if x["key"] == key), None)
    if not th or not th["stories"] or is_story(t) or t.get("id") in groups:
        return False
    return not JIRA_KEY.search(t.get("title") or "")


def theme_rank(key: str | None, themes: list[dict]) -> int:
    """Unsorted -1, then the theme's position."""
    return -1 if key is None else next(i for i, th in enumerate(themes) if th["key"] == key)


# --------------------------------------------------------------------------- rendering

def existing_vault_notes(path: Path) -> str:
    if not path.exists():
        return PRESERVE_PLACEHOLDER
    text = path.read_text(encoding="utf-8")
    start = text.find(PRESERVE_HEADING + "\n")
    if start == -1:
        return PRESERVE_PLACEHOLDER
    rest = text[start + len(PRESERVE_HEADING) + 1:]
    end = rest.find("\n## References")
    kept = (rest if end == -1 else rest[:end]).strip()
    return kept or PRESERVE_PLACEHOLDER


def member_status(t: dict) -> str:
    return t["board_status"] + (" (archived)" if t.get("archived") else "")


def story_progress(members: list[dict]) -> str:
    """'x of y done' over the cards still on the board (the taskboard sees only those)."""
    live = [m for m in members if not m.get("archived")]
    return f"{sum(m['board_status'] == DONE for m in live)} of {len(live)} done"


def card_theme(t: dict, themes: list[dict], groups: dict) -> tuple[str, bool, int] | None:
    if not themes or t.get("board_status") == "Deleted":
        return None
    key = theme_of(t, themes, groups)
    return theme_title(key, themes), no_jira(t, themes, groups), theme_rank(key, themes)


def theme_suffix(t: dict, themes: list[dict], groups: dict) -> str:
    if not themes:
        return ""
    title = theme_title(theme_of(t, themes, groups), themes)
    return f" · {title}" + (" · no Jira" if no_jira(t, themes, groups) else "")


def theme_title(key: str | None, themes: list[dict]) -> str:
    return "Unsorted" if key is None else next(th["title"] for th in themes if th["key"] == key)


def story_task_lines(members: list[tuple[str, str]], tasks: dict[str, dict], names: dict[str, str]) -> list[str]:
    """members: (card id, how) sorted by ID; one list line per card, no checkboxes."""
    return [f"- [[{names[mid]}]] · {member_status(tasks[mid])} · {how}" for mid, how in members]


def render_task(t: dict, names: dict[str, str], blocks: list[str], history: list[dict],
                body: str, keep: str, story: tuple[str, str] | None = None,
                members: list[tuple[str, str]] | None = None, tasks: dict[str, dict] | None = None,
                theme: tuple[str, bool, int] | None = None) -> str:
    """story: (story card id, how) if this card belongs to one; members: this story card's tasks;
    theme: (theme title, no Jira marker, theme rank) when the board has themes."""
    wikilinks = sorted(set(re.findall(r"\[\[([^\]|#]+)", body)))
    refs = t.get("references") or []
    docs = t.get("documentation") or []
    for r in list(refs) + list(docs):
        if r.lower().endswith(".md") and not r.lower().startswith("http"):
            wikilinks.append(Path(r.replace("\\", "/")).stem)
    related = sorted(set(w.strip() for w in wikilinks if w.strip()))
    urls = [r for r in list(refs) + list(docs) if r.lower().startswith("http")]

    deps = t.get("dependencies") or []
    done_at = next((e["ts"] for e in reversed(history) if e["to"] == DONE), None)
    if t["board_status"] != DONE:
        done_at = None

    fm = ["---", "type: backlog-task", f"task_id: {t['id']}",
          f"board_status: {yaml_str(t['board_status'])}"]
    if t.get("archived"):
        fm.append("archived: true")
    if t.get("priority"):
        fm.append(f"priority: {t['priority']}")
    fm.append("labels: [" + ", ".join(t.get("labels") or []) + "]")
    if theme:
        fm.append(f"theme: {yaml_str(theme[0])}")
        fm.append(f"theme_order: {theme[2]}")
        if theme[1]:
            fm.append("no_jira: true")
    created = iso_to_local(t.get("createdAt"))
    if created:
        fm.append(f"created: {created:%Y-%m-%d}")
    if t.get("dueDate"):
        fm.append(f"due: {t['dueDate'][:10]}")
    if done_at:
        fm.append(f"done: {done_at[:10]}")
    fm.append(f"ready: {'true' if t.get('isReady') else 'false'}")
    if members is not None and story_key(t):
        fm.append(f"story_key: {yaml_str(story_key(t))}")
    if story:
        fm.append(f'story: "[[{names[story[0]]}]]"')
        if story_key(tasks[story[0]]):
            fm.append(f"story_key: {yaml_str(story_key(tasks[story[0]]))}")
    if deps:
        fm.append("depends_on:")
        fm += [f'  - "[[{names.get(d, d)}]]"' for d in deps]
    if related:
        fm.append("related:")
        fm += [f'  - "[[{r}]]"' for r in related]
    fm.append("tags: [backlog]")
    fm.append("---")

    out = fm + [f"# {t['id']} {t['title']}", "",
                f"> [!info] Mirrored from the task board (Backlog.md, `{ROOT.as_posix()}`).",
                "> Edit on the board; this note is regenerated on every sync. Only the "
                f"*{PRESERVE_HEADING[3:]}* section is kept.", ""]
    meta = [f"**Status:** {t['board_status']}" + (" (archived)" if t.get("archived") else "")]
    if t.get("priority"):
        meta.append(f"**Priority:** {t['priority']}")
    if theme:
        meta.append(f"**Theme:** {theme[0]}" + (" · no Jira" if theme[1] else ""))
    if t.get("labels"):
        meta.append("**Labels:** " + ", ".join(t["labels"]))
    if story:
        meta.append(f"**Story:** [[{names[story[0]]}]]" + (" (by title key)" if story[1] == "title key" else ""))
    if deps:
        meta.append("**Depends on:** " + ", ".join(f"[[{names.get(d, d)}]]" for d in deps))
    if blocks:
        meta.append("**Blocks:** " + ", ".join(f"[[{names.get(b, b)}]]" for b in blocks))
    out += [" · ".join(meta), ""]
    if body:
        out += [body, ""]
    if members is not None:
        out += ["## Story tasks", ""]
        if members:
            out += [story_progress([tasks[mid] for mid, _ in members]) + ".", ""]
            out += story_task_lines(members, tasks, names) + [""]
        else:
            out += ["No tasks for this story yet.", ""]
    out += ["## Status history", ""]
    for e in history:
        frm = f"{e['from']} → " if e.get("from") else "created as "
        out.append(f"- {e['ts']} — {frm}{e['to']}")
    out += ["", PRESERVE_HEADING, "", keep, "", "## References", "", "- [[Backlog]]"]
    out += [f"- {u}" for u in urls]
    return "\n".join(out) + "\n"


def render_log(events: list[dict], names: dict[str, str]) -> str:
    out = ["---", "type: index", "tags: [backlog]", "---", "# Backlog Log", "",
           "Every status change on the task board, newest first. Generated by "
           f"`tools/vault_sync.py` in `{ROOT.as_posix()}`; do not edit.", ""]
    current_day = None
    for e in sorted(events, key=lambda e: e["ts"], reverse=True):
        day = e["ts"][:10]
        if day != current_day:
            out += ["", f"## {day}", ""]
            current_day = day
        frm = f"{e['from']} → {e['to']}" if e.get("from") else f"created ({e['to']})"
        out.append(f"- {e['ts'][11:]} [[{names.get(e['id'], e['id'] + ' ' + e['title'])}]]: {frm}")
    out += ["", "## References", "", "- [[Backlog]]"]
    return "\n".join(out) + "\n"


def render_stories(tasks: dict[str, dict], groups: dict[str, tuple[str, str]], names: dict[str, str],
                   themes: list[dict] | None = None) -> str:
    out = ["---", "type: index", "tags: [backlog]", "---", "# Stories", "",
           "The task board grouped by Jira story: story cards (label `jira`), their sub-tasks and the cards "
           "that name the story's key in their title. Generated by "
           f"`tools/vault_sync.py` in `{ROOT.as_posix()}`; do not edit.", ""]
    by_story: dict[str, list[tuple[str, str]]] = {}
    for mid, (sid, how) in groups.items():
        by_story.setdefault(sid, []).append((mid, how))
    for sid in sorted((tid for tid, t in tasks.items() if is_story(t) and not t.get("archived")),
                      key=id_sort_key):
        story = tasks[sid]
        members = sorted(by_story.get(sid, []), key=lambda m: id_sort_key(m[0]))
        out += [f"## {story['title']}", "",
                f"Story card: [[{names[sid]}]] · {member_status(story)} · "
                + story_progress([tasks[mid] for mid, _ in members]), ""]
        out += story_task_lines(members, tasks, names) if members else ["No tasks for this story yet."]
        out.append("")
    themes = themes or []
    loose = sorted((tid for tid, t in tasks.items()
                    if not is_story(t) and tid not in groups and not t.get("archived")),
                   key=lambda tid: (theme_rank(theme_of(tasks[tid], themes, groups), themes), id_sort_key(tid)))
    out += ["## No story", "", "Cards on the board that belong to no story (archived ones left out).", ""]
    out += [f"- [[{names[tid]}]] · {tasks[tid]['board_status']}" + theme_suffix(tasks[tid], themes, groups)
            for tid in loose] or ["None."]
    out += ["", "## References", "", "- [[Backlog]]"]
    return "\n".join(out) + "\n"


INDEX = """---
type: index
tags: [moc, backlog]
---
# Backlog

Mirror of the personal task board ([Backlog.md](https://github.com/MrLesk/Backlog.md) in `{board}`). The board is the place to edit: `backlog browser` (web board), `backlog board` in a terminal, or any Claude session. Notes in `Tasks/` are regenerated from it every few minutes by `tools/vault_sync.py`; only their *Vault notes* section is yours to write.

Board tasks link their topic notes through `related:`, so they show up as backlinks there. Acceptance criteria are rendered as ☐/☑ glyphs, not checkboxes, so task plugins don't pick them up.

Change history: [[Backlog Log]]. Grouped by Jira story: [[Stories]]. Tables are sorted by theme (`themes.json`), then as before.

## Open decisions
```dataview
TABLE theme AS "Theme", board_status AS "Status", priority AS "Priority", created AS "Created"
FROM "{tasks}"
WHERE contains(labels, "decision") AND board_status != "{done}" AND !archived
SORT theme_order ASC, created ASC
```

## Ready to start
Open, and every dependency done.
```dataview
TABLE theme AS "Theme", board_status AS "Status", priority AS "Priority", labels AS "Labels"
FROM "{tasks}"
WHERE ready AND board_status != "{done}" AND !archived
SORT theme_order ASC, priority ASC, created ASC
```

## Blocked or waiting
```dataview
TABLE theme AS "Theme", board_status AS "Status", depends_on AS "Depends on"
FROM "{tasks}"
WHERE board_status != "{done}" AND !archived AND (!ready OR board_status = "{waiting}")
SORT theme_order ASC, created ASC
```

## Done in the last 14 days
```dataview
TABLE done AS "Done", labels AS "Labels"
FROM "{tasks}"
WHERE board_status = "{done}" AND done >= date(today) - dur(14 days)
SORT done DESC
```
"""


def render_index() -> str:
    return INDEX.format(board=ROOT.as_posix(), tasks=f"{MIRROR_FOLDER}/Tasks", done=DONE, waiting=WAITING)


# --------------------------------------------------------------------------- main

def sync() -> None:
    state = {"tasks": {}, "events": []}
    if STATE_FILE.exists():
        state = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    known: dict = state["tasks"]
    events: list = state["events"]

    tasks = load_tasks()
    live_ids = {t["id"] for t in tasks}
    stamp = now()

    # tasks that left the list: archived (file in an archive folder) or deleted
    for tid, prev in known.items():
        if tid in live_ids or prev.get("gone"):
            continue
        path = find_task_file(tid)
        t = dict(prev["task"])
        t["archived"] = True
        t["board_status"] = read_file_status(path) or prev["status"]
        new_status = t["board_status"] if path else "Deleted"
        if not path:
            t["board_status"] = "Deleted"
        events.append({"ts": f"{stamp:%Y-%m-%d %H:%M}", "id": tid, "title": t["title"],
                       "from": prev["status"], "to": ("archived" if path else "deleted")})
        prev.update(status=new_status, task=t, body=task_body(path) if path else prev.get("body", ""),
                    gone=True)

    for t in tasks:
        tid = t["id"]
        t["board_status"] = t["status"]
        prev = known.get(tid)
        if prev is None:
            created = iso_to_local(t.get("createdAt")) or stamp
            events.append({"ts": f"{created:%Y-%m-%d %H:%M}", "id": tid, "title": t["title"],
                           "from": None, "to": t["status"]})
        elif prev["status"] != t["status"] or prev.get("gone"):
            changed = iso_to_local(t.get("updatedAt")) or stamp
            events.append({"ts": f"{changed:%Y-%m-%d %H:%M}", "id": tid, "title": t["title"],
                           "from": prev["status"], "to": t["status"]})
        known[tid] = {"status": t["status"], "task": t, "file": (prev or {}).get("file"),
                      "body": task_body(find_task_file(tid))}

    names = {tid: note_name(tid, v["task"]["title"]) for tid, v in known.items()}
    blocks: dict[str, list[str]] = {}
    for tid, v in known.items():
        for d in v["task"].get("dependencies") or []:
            blocks.setdefault(d, []).append(tid)

    # stories: grouped over every mirrored card (live and archived); deleted cards take no part
    cards = {tid: v["task"] for tid, v in known.items() if v["task"].get("board_status") != "Deleted"}
    groups = story_groups(cards)
    themes = load_themes(ROOT)
    members_of: dict[str, list[tuple[str, str]]] = {tid: [] for tid, t in cards.items() if is_story(t)}
    for mid, (sid, how) in groups.items():
        members_of[sid].append((mid, how))
    for lst in members_of.values():
        lst.sort(key=lambda m: id_sort_key(m[0]))

    written = 0
    for tid, v in known.items():
        target = TASK_OUT / f"{names[tid]}.md"
        old = v.get("file")
        if old and old != target.name:
            old_path = TASK_OUT / old
            if old_path.exists() and not target.exists():
                os.replace(old_path, target)
                log(f"renamed {old} -> {target.name}")
        history = [e for e in events if e["id"] == tid]
        content = render_task(v["task"], names, sorted(blocks.get(tid, [])), history,
                              v.get("body", ""), existing_vault_notes(target),
                              story=groups.get(tid), members=members_of.get(tid), tasks=cards,
                              theme=card_theme(v['task'], themes, groups))
        if write_if_changed(target, content):
            written += 1
        v["file"] = target.name

    if write_if_changed(OUT / "Backlog Log.md", render_log(events, names)):
        written += 1
    if write_if_changed(OUT / "Stories.md", render_stories(cards, groups, names, themes)):
        written += 1
    index = OUT / "Backlog.md"
    if not index.exists():
        write_if_changed(index, render_index())
        written += 1

    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps(state, indent=1, ensure_ascii=False), encoding="utf-8")
    if written:
        log(f"sync ok: {len(tasks)} tasks, {written} vault files written")


if __name__ == "__main__":
    if VAULT_ROOT is None:
        print("vault_sync: no vault configured (vault_dir is null), nothing to mirror")
        sys.exit(0)
    try:
        if not VAULT_ROOT.is_dir():
            raise RuntimeError(f"vault_dir {VAULT_ROOT.as_posix()} does not exist")
        sync()
    except Exception as exc:  # noqa: BLE001 - scheduled task has no console; record and fail
        log("sync FAILED\n" + traceback.format_exc())
        print(f"vault_sync: {exc} (details in {LOG_FILE.as_posix()})", file=sys.stderr)
        sys.exit(1)
