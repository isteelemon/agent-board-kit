"""The theme and story rule, in one place for both Python tools (TASK-89, from the review of TASK-80).

vault_sync.py and claim.py each used to carry their own copy of `load_themes`, `theme_of`, `theme_rank` and
`story_groups` (claim.py's `story_groups` even had a thinner return type than vault_sync.py's). Both tools still
run as `python -I <board_dir>/tools/<tool>.py` (CONTRACT.md section 3: `-I` keeps a script's own folder off
`sys.path`, so a tool cannot import a shared module without help); each inserts its own folder with
`sys.path.insert(0, str(Path(__file__).resolve().parent))` before `import theme_rule`, so this file is found
next to it. Unlike `load_config()` (one small copy per tool, reads the user config) this module reads nothing
and calls nothing: pure functions over Backlog.md task dicts (`id`, `title`, `labels`, `parentTaskId`) and
`themes.json`, safe to share.

Python twin of `herdr/mods/taskboard/themes.js` and `stories.js` (TASK-79/80); both are tested against the
shared case list `tests/theme-cases.json` (`tests/test_themes.py`). Keep them in step.

Stories: a card with label `jira` is a story card; its key is the KEY-nnnn at the start of its title. A card
belongs to a story if its parent (Backlog.md sub-task) is a story card, otherwise if its title contains a story
card's key on word boundaries (first match in the title wins; with the same key on two story cards the lower ID
owns it). A story card belongs to no story.

Themes: `<board_dir>/themes.json` = `{"themes": [{"key", "title", "color", "stories"?: true}]}`, top to bottom;
missing or broken file = no themes. A card has one theme, as a label `theme-<key>`; several: the first in theme
order. Without one, a story card or a card belonging to a story gets the theme flagged `"stories": true`;
everything else is Unsorted (rank -1, listed first). "No Jira" marker: a card in a stories theme that is no
story card, belongs to no story and has no `KEY-nnn` in its title.

Stdlib only, Python 3.12.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

STORY_LABEL = "jira"  # story cards imported from Jira (import_jira_csv.py): parents, never worked by an agent
# ASCII word boundaries, so Python matches exactly what JavaScript's \b matches in the taskboard mod
STORY_KEY_AT_START = re.compile(r"^\s*([A-Z][A-Z0-9_]*-\d+)\b", re.ASCII)
THEME_PREFIX = "theme-"
JIRA_KEY = re.compile(r"\b[A-Z][A-Z0-9_]*-[0-9]+\b", re.ASCII)


def is_story(t: dict) -> bool:
    return STORY_LABEL in (str(label).lower() for label in t.get("labels") or [])


def story_key(t: dict) -> str | None:
    m = STORY_KEY_AT_START.match(t.get("title") or "")
    return m.group(1) if m else None


def id_sort_key(task_id: str) -> tuple[int, ...]:
    """TASK-13 < TASK-13.1 < TASK-13.2 < TASK-14 (numeric parts, not text)."""
    return tuple(int(n) for n in re.findall(r"\d+", task_id))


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
