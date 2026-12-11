"""Install the agent board kit for the current user.

    python install.py                      dry run: show what would be written, merged or skipped
    python install.py --apply              do it
    python install.py --config my.json     take the config values from a file instead of asking
    python install.py --replace-key ctrl-shift-j --apply
                                           bind a kit shortcut although the key is taken
    python install.py --uninstall          dry run of the removal (add --apply to remove)
    python install.py --home DIR           install into DIR as the home folder (test profile); the user
                                           environment and the scheduled task are left alone

Rules (docs/CONTRACT.md section 9): dry run by default; a file that exists and was not written by the kit
(or was changed since) is skipped and reported, never overwritten; keys.json, ~/.claude/settings.json and
~/.claude/CLAUDE.md are merged; a second --apply changes nothing. What the kit wrote is recorded in
~/.agent-board/installed.json, so an update can replace untouched kit files and --uninstall can remove them.

Exit codes: 0 done, 3 done but something needs attention (see the summary), 1 error (nothing written),
2 usage or config error. Python 3.12, stdlib only.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

KIT = Path(__file__).resolve().parent
MANIFEST_VERSION = 1
SECTION_START = "<!-- agent-board:start -->"
SECTION_END = "<!-- agent-board:end -->"
SCHEDULED_TASK = "Agent board vault sync"
ALLOW_ON_BATTERY = ("$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries "
                    "-ExecutionTimeLimit (New-TimeSpan -Minutes 10); "
                    "Set-ScheduledTask -TaskName '{name}' -Settings $s | Out-Null")
COMMS_HOOK = "agent-comms-check.sh"
COMMS_TEMPLATE = "COMMS.md.tmpl"

STATUS_KEYS = ["refine", "todo", "ready", "in_progress", "agent_review", "owner_review", "waiting", "done"]
STATUS_DEFAULTS = {
    "refine": "To Be Refined",
    "todo": "To Do",
    "ready": "Ready for Agent",
    "in_progress": "In Progress",
    "agent_review": "Agent Review",
    "owner_review": None,  # "<owner_name> Review"
    "waiting": "Waiting",
    "done": "Done",
}
REQUIRED_KEYS = ["owner_name", "owner_short", "board_dir", "worktree_root", "python", "backlog_exe"]
PATH_KEYS = ["board_dir", "worktree_root", "backlog_exe", "vault_dir", "agent_comms_dir"]
BLOCKS = {"VAULT": "vault_dir", "AGENT_COMMS": "agent_comms_dir"}
TOKEN = re.compile(r"\{\{([#/]?)([A-Za-z0-9_]+)\}\}")


class InstallError(Exception):
    pass


class ConfigError(InstallError):
    pass


# ---------------------------------------------------------------- helpers

def posix(p: str | Path) -> str:
    return Path(os.path.expanduser(str(p))).as_posix()


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read_bytes(p: Path) -> bytes | None:
    try:
        return p.read_bytes()
    except FileNotFoundError:
        return None


def dumps(obj, crlf: bool = False) -> bytes:
    text = json.dumps(obj, indent=2, ensure_ascii=False) + "\n"
    if crlf:
        text = text.replace("\n", "\r\n")
    return text.encode("utf-8")


def load_json(p: Path, what: str):
    try:
        return json.loads(p.read_text(encoding="utf-8-sig"))
    except json.JSONDecodeError as e:
        raise InstallError(f"{what} is not valid JSON ({p}): {e}") from None


# ---------------------------------------------------------------- config

def example_defaults() -> dict:
    """Optional keys and their defaults come from config.example.json (CONTRACT.md section 3: every new key
    has its default there). Required keys are asked for, never taken from the example."""
    p = KIT / "config.example.json"
    if not p.is_file():
        return {}
    ex = load_json(p, "config.example.json")
    return {k: v for k, v in ex.items() if k not in REQUIRED_KEYS and k != "statuses"}


def complete_config(cfg: dict) -> dict:
    out = dict(cfg)
    for k, v in example_defaults().items():
        out.setdefault(k, v)
    out.setdefault("vault_dir", None)
    out.setdefault("vault_backlog_folder", "Backlog")
    out.setdefault("agent_comms_dir", None)
    missing = [k for k in REQUIRED_KEYS if not str(out.get(k) or "").strip()]
    if missing:
        raise ConfigError(f"config is missing {', '.join(missing)}")
    for k in PATH_KEYS:
        if out.get(k):
            out[k] = posix(out[k])
        elif k in ("vault_dir", "agent_comms_dir"):
            out[k] = None
    if "/" in out["python"] or "\\" in out["python"]:
        out["python"] = posix(out["python"])
    statuses = dict(out.get("statuses") or {})
    for k in STATUS_KEYS:
        if not statuses.get(k):
            statuses[k] = STATUS_DEFAULTS[k] or f"{out['owner_name']} Review"
    out["statuses"] = {k: statuses[k] for k in STATUS_KEYS} | {
        k: v for k, v in statuses.items() if k not in STATUS_KEYS}
    if not Path(out["board_dir"]).is_absolute():
        raise ConfigError(f"board_dir must be an absolute path: {out['board_dir']}")
    return out


def ask(prompt: str, default: str | None) -> str:
    shown = f" [{default}]" if default not in (None, "") else ""
    try:
        answer = input(f"{prompt}{shown}: ").strip()
    except EOFError:  # on Windows NUL passes isatty(), so a closed stdin ends up here
        raise ConfigError("no config yet and no answers (stdin closed): pass --config FILE") from None
    return answer or (default or "")


def ask_config(home: Path) -> dict:
    if not sys.stdin.isatty():
        raise ConfigError("no config yet: pass --config FILE or run install.py in a terminal to answer the questions")
    print("No config yet. Answer a few questions (Enter keeps the value in brackets).")
    name = ask("Your name, as the board shows it", None)
    short = re.sub(r"[^a-z0-9]", "", name.lower()) or "owner"
    short = ask("Short name, lowercase (file names)", short)
    board = ask("Board folder (Backlog.md board, BACKLOG_CWD)", posix(home / "agent-board"))
    wt = ask("Folder for agents' git worktrees", posix(home / "git" / "wt"))
    py = ask("Python 3.12 for hooks and tools", posix(sys.executable))
    found = shutil.which("backlog")
    bl = ask("Backlog.md exe", posix(found) if found else None)
    vault = ask("Obsidian vault folder (empty = no vault)", "")
    comms = ask("Shared Agent_Comms folder (empty = off)", "")
    cfg = {"owner_name": name, "owner_short": short, "board_dir": board, "worktree_root": wt,
           "python": py, "backlog_exe": bl, "vault_dir": vault or None, "agent_comms_dir": comms or None}
    review = ask("Name of the column where you review", f"{name} Review")
    cfg["statuses"] = {"owner_review": review}
    return cfg


# ---------------------------------------------------------------- templates

def placeholders(cfg: dict, paths: "Paths") -> dict:
    vals = {
        "OWNER_NAME": cfg["owner_name"],
        "OWNER_SHORT": cfg["owner_short"],
        "BOARD_DIR": cfg["board_dir"],
        "WORKTREE_ROOT": cfg["worktree_root"],
        "VAULT_DIR": cfg["vault_dir"] or "",
        "VAULT_BACKLOG_FOLDER": cfg["vault_backlog_folder"] or "",
        "AGENT_COMMS_DIR": cfg["agent_comms_dir"] or "",
        "PYTHON": cfg["python"],
        "BACKLOG_EXE": cfg["backlog_exe"],
        "CLAUDE_DIR": posix(paths.claude),
        "HOOKS_DIR": posix(paths.claude / "hooks"),
        "AGENT_BOARD_DIR": posix(paths.state),
    }
    for k in STATUS_KEYS:
        vals[f"STATUS_{k.upper()}"] = cfg["statuses"][k]
    return vals


def render(text: str, values: dict, flags: dict, name: str) -> str:
    """Fill {{NAME}} placeholders and keep or drop {{#BLOCK}}...{{/BLOCK}} (CONTRACT.md section 6)."""
    text = text.replace("\r\n", "\n")

    def span(m: re.Match) -> tuple[int, int]:
        # a marker alone on its line takes the whole line with it, so a block leaves no empty line
        s, e = m.start(), m.end()
        ls = text.rfind("\n", 0, s) + 1
        le = text.find("\n", e)
        le = len(text) if le == -1 else le
        if text[ls:s].strip() == "" and text[e:le].strip() == "":
            return ls, min(le + 1, len(text))
        return s, e

    cuts: list[tuple[int, int]] = []
    open_m: re.Match | None = None
    for m in TOKEN.finditer(text):
        kind, key = m.group(1), m.group(2)
        line = text.count("\n", 0, m.start()) + 1
        if kind == "":
            if key not in values:
                raise InstallError(f"{name}:{line}: unknown placeholder {{{{{key}}}}}")
            continue
        if key not in flags:
            raise InstallError(f"{name}:{line}: unknown block {{{{{kind}{key}}}}}")
        if kind == "#":
            if open_m:
                raise InstallError(f"{name}:{line}: block {key} opened inside block {open_m.group(2)} (blocks do not nest)")
            open_m = m
        else:
            if not open_m or open_m.group(2) != key:
                raise InstallError(f"{name}:{line}: {{{{/{key}}}}} without a matching {{{{#{key}}}}}")
            if flags[key]:
                cuts += [span(open_m), span(m)]
            else:
                cuts.append((span(open_m)[0], span(m)[1]))
            open_m = None
    if open_m:
        line = text.count("\n", 0, open_m.start()) + 1
        raise InstallError(f"{name}:{line}: block {open_m.group(2)} is not closed")
    for s, e in sorted(cuts, reverse=True):
        text = text[:s] + text[e:]
    return TOKEN.sub(lambda m: str(values[m.group(2)]), text)


# ---------------------------------------------------------------- plan

@dataclass
class Paths:
    home: Path
    herdr: Path
    claude: Path
    state: Path
    config: Path
    manifest: Path


@dataclass
class Plan:
    cfg: dict
    paths: Paths
    apply: bool
    test_home: bool
    manifest: dict
    lines: list[str] = field(default_factory=list)
    attention: list[str] = field(default_factory=list)
    steps: list = field(default_factory=list)  # callables run in order on --apply
    new_files: dict = field(default_factory=dict)  # path -> sha of every kit file in this install
    considered: set = field(default_factory=set)  # every target this install looked at
    mods: list[Path] = field(default_factory=list)

    def say(self, verb: str, target, note: str = "") -> None:
        self.lines.append(f"  {verb:<8} {posix(target) if isinstance(target, Path) else target}"
                          + (f"  ({note})" if note else ""))

    def warn(self, verb: str, target, note: str) -> None:
        self.say(verb, target, note)
        self.attention.append(f"{posix(target) if isinstance(target, Path) else target}: {note}")


def owned(plan: Plan, target: Path, current: bytes) -> bool:
    """The file is the kit's: written by an earlier install and unchanged since."""
    return plan.manifest.get("files", {}).get(posix(target)) == sha(current)


def plan_file(plan: Plan, target: Path, data: bytes) -> None:
    plan.considered.add(posix(target))
    current = read_bytes(target)
    if current == data:
        plan.say("same", target)
        plan.new_files[posix(target)] = sha(data)
        return
    if current is not None and not owned(plan, target, current):
        why = "changed since the kit wrote it" if posix(target) in plan.manifest.get("files", {}) \
            else "exists and was not written by the kit"
        plan.warn("skip", target, f"{why}; move it away and re-run to take the kit's version")
        return
    plan.say("update" if current is not None else "write", target)
    plan.new_files[posix(target)] = sha(data)

    def run(target=target, data=data):
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    plan.steps.append(run)


def source(plan: Plan, rel: str) -> Path | None:
    p = KIT / rel
    if not p.exists():
        plan.warn("missing", f"kit:{rel}", "not in this kit folder; that part is not installed")
        return None
    return p


def plan_mods(plan: Plan) -> None:
    mods_src = source(plan, "herdr/mods")
    if not mods_src:
        return
    local = dumps(plan.cfg)
    for mod in sorted(p for p in mods_src.iterdir() if p.is_dir()):
        dest = plan.paths.herdr / "mods" / mod.name
        files = [f for f in mod.rglob("*") if f.is_file() and f.name != "local.json"
                 and "__pycache__" not in f.parts]
        # mod.json first, then the rest (herdr must see the manifest before the JS files)
        files.sort(key=lambda f: (f.relative_to(mod).as_posix() != "mod.json", f.relative_to(mod).as_posix()))
        if dest.exists() and not any(k.startswith(posix(dest) + "/") for k in plan.manifest.get("files", {})):
            differs = [f for f in files if read_bytes(dest / f.relative_to(mod)) != f.read_bytes()]
            if differs:
                plan.warn("skip", dest, "a mod of this name exists and was not installed by the kit; "
                                        "move it away and re-run")
                continue
        for f in files:
            plan_file(plan, dest / f.relative_to(mod), f.read_bytes())
        plan_file(plan, dest / "local.json", local)
        plan.mods.append(dest)


def plan_keys(plan: Plan, replace: set[str]) -> None:
    src = source(plan, "herdr/keys.add.json")
    if not src:
        return
    target = plan.paths.herdr / "keys.json"
    add = load_json(src, "herdr/keys.add.json")
    if not target.is_file():
        plan.warn("skip", target, "keys.json missing: start herdr-app once (it writes the default shortcuts), "
                                  "then re-run")
        return
    raw = target.read_bytes()
    doc = load_json(target, "keys.json")
    before = json.dumps(doc, sort_keys=True)
    prev = plan.manifest.get("keys_added", {})
    replaced: dict = dict(plan.manifest.get("keys_replaced", {}))  # ref -> the user's binding before
    added: dict = {}
    for section, binds in add.items():
        sec = doc.setdefault(section, {})
        for key, action in binds.items():
            ref = f"{section}/{key}"
            if key not in sec:
                sec[key] = action
                added[ref] = action
                plan.say("add key", f"{section} {key} -> {action}")
            elif sec[key] == action:
                if ref in prev:
                    added[ref] = action
            elif ref in prev and sec[key] == prev[ref]:
                sec[key] = action  # the kit's own older binding: update it
                added[ref] = action
                plan.say("upd key", f"{section} {key} -> {action}")
            elif key in replace:
                plan.say("replace", f"{section} {key}: {sec[key]} -> {action}", "--replace-key")
                replaced[ref] = sec[key]
                sec[key] = action
                added[ref] = action
            else:
                plan.warn("key", f"{section} {key}", f"already bound to {sec[key]!r}; the kit wants {action!r}. "
                                                     f"Re-run with --replace-key {key} to take it")
    # kit shortcuts an earlier install added that the kit no longer has: removed (or the user's own binding from
    # before --replace-key restored) while they still hold the kit's action; a key the user rebound stays theirs
    wanted = {f"{section}/{key}" for section, binds in add.items() for key in binds}
    for ref, action in prev.items():
        if ref in wanted:
            continue
        section, key = ref.split("/", 1)
        if doc.get(section, {}).get(key) != action:
            continue
        if ref in replaced:
            doc[section][key] = replaced[ref]
            plan.say("restore", f"{section} {key} -> {replaced[ref]}", "no longer a kit shortcut; your binding before")
        else:
            del doc[section][key]
            plan.say("del key", f"{section} {key}", "no longer a kit shortcut")
    plan.manifest["keys_added"] = added
    plan.manifest["keys_replaced"] = {r: v for r, v in replaced.items() if r in added}
    if json.dumps(doc, sort_keys=True) == before:
        plan.say("same", target)
        return
    data = dumps(doc, crlf=b"\r\n" in raw)
    plan.say("merge", target)
    plan.steps.append(lambda: target.write_bytes(data))


def hook_script(cmd: str) -> str | None:
    m = re.search(r"([A-Za-z0-9_.-]+\.(?:sh|py))", cmd)
    return m.group(1) if m else None


def plan_settings(plan: Plan, values: dict, flags: dict, installed_hooks: set[str]) -> None:
    src = source(plan, "claude/settings.hooks.json")
    if not src:
        return
    rendered = render(src.read_text(encoding="utf-8"), values, flags, "claude/settings.hooks.json")
    try:
        kit = json.loads(rendered)
    except json.JSONDecodeError as e:
        raise InstallError(f"claude/settings.hooks.json is not valid JSON after rendering: {e}") from None
    target = plan.paths.claude / "settings.json"
    raw = read_bytes(target)
    doc = load_json(target, "settings.json") if raw is not None else {}
    before = json.dumps(doc, sort_keys=True)
    prev: dict = plan.manifest.get("hook_commands", {})
    added: dict = {}
    hooks = doc.setdefault("hooks", {})
    kit_hooks = {p.name for p in (KIT / "claude" / "hooks").glob("*.sh")}
    for event, groups in kit.get("hooks", {}).items():
        for group in groups:
            home = None  # the kit's group, appended as its own group once it gets a hook
            for h in group.get("hooks", []):
                cmd = h.get("command", "")
                script = hook_script(cmd)
                if script and script in kit_hooks and script not in installed_hooks:
                    continue  # its feature is off (Agent_Comms): the entry is not merged
                existing = [(g, x) for g in hooks.get(event, []) for x in g.get("hooks", [])]
                if any(x.get("command") == cmd for _, x in existing):
                    added.setdefault(event, []).append(cmd)
                    continue
                same_script = [(g, x) for g, x in existing if script and hook_script(x.get("command", "")) == script]
                ours = [(g, x) for g, x in same_script if x.get("command") in prev.get(event, [])]
                if ours:
                    for _, x in ours:
                        x.update(h)
                    added.setdefault(event, []).append(cmd)
                    plan.say("upd hook", f"{event} {script}")
                    continue
                if same_script:
                    plan.warn("hook", f"{event} {script}", "a hook for this script exists with another command; "
                                                           "left as it is, remove it and re-run to take the kit's")
                    continue
                if home is None:
                    home = {k: v for k, v in group.items() if k != "hooks"} | {"hooks": []}
                    hooks.setdefault(event, []).append(home)
                home["hooks"].append(h)
                added.setdefault(event, []).append(cmd)
                plan.say("add hook", f"{event} {script or cmd}")
    # entries an earlier install added that this one no longer has (a feature switched off): remove them
    for event, cmds in prev.items():
        stale = set(cmds) - set(added.get(event, []))
        if not stale:
            continue
        groups = hooks.get(event, [])
        for g in groups:
            for x in g.get("hooks", []):
                if x.get("command") in stale:
                    plan.say("del hook", f"{event} {hook_script(x['command']) or x['command']}", "no longer installed")
            g["hooks"] = [x for x in g.get("hooks", []) if x.get("command") not in stale]
        hooks[event] = [g for g in groups if g.get("hooks")]
        if not hooks[event]:
            del hooks[event]
    if not hooks:
        doc.pop("hooks", None)
    plan.manifest["hook_commands"] = added
    if json.dumps(doc, sort_keys=True) == before:
        plan.say("same", target)
        return
    data = dumps(doc, crlf=raw is not None and b"\r\n" in raw)
    plan.say("merge" if raw is not None else "write", target)

    def run():
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    plan.steps.append(run)


def section_text(body: str) -> str:
    return f"{SECTION_START}\n{body.rstrip(chr(10))}\n{SECTION_END}\n"


def plan_claude_md(plan: Plan, values: dict, flags: dict) -> None:
    src = source(plan, "claude/CLAUDE.board.md.tmpl")
    if not src:
        return
    body = render(src.read_text(encoding="utf-8"), values, flags, "claude/CLAUDE.board.md.tmpl")
    target = plan.paths.claude / "CLAUDE.md"
    raw = read_bytes(target)
    text = raw.decode("utf-8-sig") if raw is not None else ""
    crlf = "\r\n" in text
    text = text.replace("\r\n", "\n")
    sec = section_text(body)
    s, e = text.find(SECTION_START), text.find(SECTION_END)
    if (s == -1) != (e == -1) or (s != -1 and e < s):
        plan.warn("skip", target, f"only one of the markers {SECTION_START} / {SECTION_END}; fix the file and re-run")
        return
    if s == -1:
        heading = next((ln for ln in body.splitlines() if ln.startswith("#")), None)
        if heading and heading in text:
            plan.warn("note", target, f"it already has a section {heading!r} outside the markers; the kit "
                                      "appends its own, remove the old one by hand")
        new = (text.rstrip("\n") + "\n\n" if text.strip() else "") + sec
    else:
        end = e + len(SECTION_END)
        if text[end:end + 1] == "\n":
            end += 1
        new = text[:s] + sec + text[end:]
    if new == text:
        plan.say("same", target, "board section")
        return
    data = (new.replace("\n", "\r\n") if crlf else new).encode("utf-8")
    plan.say("merge" if raw is not None else "write", target, "board section between markers")

    def run():
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    plan.steps.append(run)


def read_statuses(config_yml: str) -> list[str]:
    m = re.search(r"^statuses:\s*\[(.*?)\]", config_yml, re.M | re.S)
    if m:
        return [a or b for a, b in re.findall(r'"([^"]*)"|\'([^\']*)\'', m.group(1))]
    m = re.search(r"^statuses:\s*\n((?:[ \t]+-.*\n?)+)", config_yml, re.M)
    if m:
        return [ln.split("-", 1)[1].strip().strip("'\"") for ln in m.group(1).splitlines()]
    return []


def merge_statuses(have: list[str], want: list[str]) -> list[str]:
    """The board's statuses plus the kit's missing ones, each put before the next kit status the board has (else
    last). The board's own order and extra statuses stay as they are (TASK-116: To Be Refined left of To Do)."""
    out = list(have)
    for i, s in enumerate(want):
        if s in out:
            continue
        after = next((out.index(n) for n in want[i + 1:] if n in out), len(out))
        out.insert(after, s)
    return out


def plan_board(plan: Plan, values: dict, flags: dict) -> None:
    board = Path(plan.cfg["board_dir"])
    yml = board / "backlog" / "config.yml"
    want = [plan.cfg["statuses"][k] for k in STATUS_KEYS]
    if yml.is_file():
        have = read_statuses(yml.read_text(encoding="utf-8-sig"))
        missing = [s for s in want if s not in have]
        if not missing:
            plan.say("keep", yml, "existing board, all statuses present")
            return
        raw = yml.read_bytes()
        text = raw.decode("utf-8-sig")
        if not re.search(r"^statuses:\s*\[[^\]\n]*\]\s*$", text, re.M):
            plan.warn("keep", yml, "existing board; statuses missing from config.yml (add them by hand): " + ", ".join(missing))
            return
        merged = merge_statuses(have, want)
        line = "statuses: [" + ", ".join(json.dumps(s) for s in merged) + "]"
        new = re.sub(r"^statuses:.*$", lambda _: line, text, count=1, flags=re.M)
        data = (b"\xef\xbb\xbf" if raw.startswith(b"\xef\xbb\xbf") else b"") + new.encode("utf-8")
        plan.say("merge", yml, "existing board, statuses added: " + ", ".join(missing))
        plan.steps.append(lambda: yml.write_bytes(data))
        return
    exe = plan.cfg["backlog_exe"]
    if not (Path(exe).is_file() or shutil.which(exe)):
        plan.warn("skip", board, f"no board yet and Backlog.md not found at {exe}; install it and re-run")
        return
    tmpl = KIT / "board/templates/config.yml.tmpl"
    if tmpl.is_file():
        content = render(tmpl.read_text(encoding="utf-8"), values, flags, "board/templates/config.yml.tmpl")
    else:
        plan.warn("missing", "kit:board/templates/config.yml.tmpl", "statuses written into backlog's own config.yml")
        content = None
    plan.say("run", f"backlog init in {posix(board)}", "new board")
    plan.say("write", yml, "board statuses: " + ", ".join(want))

    def run():
        board.mkdir(parents=True, exist_ok=True)
        env = os.environ | {"BACKLOG_CWD": str(board)}  # never init the board BACKLOG_CWD points at
        r = subprocess.run([exe, "init", Path(board).name, "--defaults", "--no-git", "--integration-mode", "none"],
                           cwd=board, env=env, capture_output=True, text=True, encoding="utf-8", errors="replace")
        if r.returncode != 0 or not yml.is_file():
            raise InstallError(f"backlog init failed in {board}: {r.stdout[-400:]}{r.stderr[-400:]}")
        if content is not None:
            yml.write_bytes(content.encode("utf-8"))
        else:
            text = yml.read_text(encoding="utf-8")
            line = "statuses: [" + ", ".join(json.dumps(s) for s in want) + "]"
            yml.write_bytes(re.sub(r"^statuses:.*$", lambda _: line, text, count=1, flags=re.M).encode("utf-8"))
    plan.steps.append(run)


def user_env(name: str) -> str | None:
    if os.name == "nt":
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as k:
                return winreg.QueryValueEx(k, name)[0]
        except OSError:
            return None
    return os.environ.get(name)


def plan_env(plan: Plan) -> None:
    board = plan.cfg["board_dir"]
    if plan.test_home:
        plan.say("leave", "BACKLOG_CWD", "--home: the user environment is not touched")
        return
    cur = user_env("BACKLOG_CWD")
    if cur and posix(cur).rstrip("/").lower() == board.rstrip("/").lower():
        plan.say("same", "BACKLOG_CWD", board)
    elif cur:
        plan.warn("leave", "BACKLOG_CWD", f"set to {cur}, not to the board {board}; change it yourself if wanted")
    elif os.name == "nt":
        plan.say("set", "BACKLOG_CWD", f"{board} (user environment; new terminals see it)")
        plan.steps.append(lambda: subprocess.run(["setx", "BACKLOG_CWD", str(Path(board))], check=True,
                                                 capture_output=True))
    else:
        plan.warn("todo", "BACKLOG_CWD", f"add  export BACKLOG_CWD=\"{board}\"  to your shell profile")


def pythonw(py: str) -> str:
    p = Path(py)
    if p.name.lower() == "python.exe" and (p.parent / "pythonw.exe").is_file():
        return posix(p.parent / "pythonw.exe")
    return py


def task_exists(name: str) -> bool:
    return subprocess.run(["schtasks", "/Query", "/TN", name], capture_output=True).returncode == 0


def plan_schedule(plan: Plan) -> None:
    if not plan.cfg.get("vault_dir"):
        old = plan.manifest.get("scheduled_task")
        plan.manifest["scheduled_task"] = None
        if old and not plan.test_home and os.name == "nt" and task_exists(old):
            plan.say("delete", f"scheduled task {old!r}", "vault switched off")
            plan.steps.append(lambda: subprocess.run(["schtasks", "/Delete", "/TN", old, "/F"], check=True,
                                                     capture_output=True))
        return  # no vault, no mirror task (CONTRACT.md section 9)
    script = Path(plan.cfg["board_dir"]) / "tools" / "vault_sync.py"
    if plan.test_home:
        plan.say("leave", f"scheduled task {SCHEDULED_TASK!r}", "--home: not created")
        return
    if os.name != "nt":
        plan.warn("todo", "vault mirror", f"add a cron line: */5 * * * * {plan.cfg['python']} -I {posix(script)}")
        return
    if task_exists(SCHEDULED_TASK):
        plan.say("same", f"scheduled task {SCHEDULED_TASK!r}")
        plan.manifest["scheduled_task"] = SCHEDULED_TASK
        return
    plan.say("create", f"scheduled task {SCHEDULED_TASK!r}", "vault mirror every 5 minutes")
    plan.manifest["scheduled_task"] = SCHEDULED_TASK
    tr = f'"{Path(pythonw(plan.cfg["python"]))}" -I "{script}"'
    plan.steps.append(lambda: subprocess.run(
        ["schtasks", "/Create", "/TN", SCHEDULED_TASK, "/SC", "MINUTE", "/MO", "5", "/TR", tr],
        check=True, capture_output=True))
    # schtasks creates tasks that never start on battery (and stop when it unplugs): a laptop would get no
    # mirror. schtasks has no flag for it, so the power settings are cleared afterwards.
    plan.steps.append(lambda: subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                                              ALLOW_ON_BATTERY.format(name=SCHEDULED_TASK)],
                                             check=True, capture_output=True))


def plan_stale(plan: Plan) -> None:
    """Kit files from an earlier install that this install no longer has (a feature switched off, a file
    dropped from the kit): removed if unchanged, else reported."""
    removed: list[Path] = []
    heading = False
    for path, digest in plan.manifest.get("files", {}).items():
        if path in plan.considered:
            continue
        if not heading:
            plan.lines.append("no longer in the kit")
            heading = True
        p = Path(path)
        cur = read_bytes(p)
        if cur is None:
            continue
        if sha(cur) == digest:
            plan.say("remove", p, "no longer part of this install")
            removed.append(p)
        else:
            plan.warn("leave", p, "no longer part of this install but changed since; delete it yourself")
    # a mod dropped from the kit: also the files herdr-app check wrote into it, then its folder once empty
    mods = plan.paths.herdr / "mods"
    for d in sorted({p.parent for p in removed if p.parent.parent == mods} - set(plan.mods)):
        for g in HERDR_GENERATED:
            if (d / g).is_file():
                plan.say("remove", d / g, "written by herdr-app check")
                removed.append(d / g)

    # folders the removed files leave empty go too (a mod folder, its themes/, <board>/usage), never a shared root
    paths = plan.paths
    roots = frozenset({paths.home, paths.herdr, mods, paths.herdr / "layouts", paths.claude, paths.claude / "hooks",
                       Path(plan.cfg["board_dir"])})

    def remove_files(removed=tuple(removed)):
        for p in removed:
            p.unlink(missing_ok=True)
        for d in sorted({p.parent for p in removed}, key=lambda d: len(d.parts), reverse=True):
            while d not in roots and d.is_dir() and not any(d.iterdir()):
                d.rmdir()
                d = d.parent
    if removed:
        plan.steps.append(remove_files)


def build_plan(args, paths: Paths) -> Plan:
    manifest = load_json(paths.manifest, "installed.json") if paths.manifest.is_file() else {}
    # config
    cfg_lines = []
    if paths.config.is_file():
        raw_cfg = load_json(paths.config, "config.json")
        cfg_note = ("reused", "existing config")
        if args.config and load_json(Path(args.config), "--config") != raw_cfg:
            cfg_lines.append(f"--config ignored: {posix(paths.config)} exists and is reused; edit that file instead")
    elif args.config:
        raw_cfg = load_json(Path(args.config), "--config")
        cfg_note = ("write", f"from {posix(args.config)}")
    else:
        raw_cfg = ask_config(paths.home)
        cfg_note = ("write", "from your answers")
    cfg = complete_config(raw_cfg)
    plan = Plan(cfg=cfg, paths=paths, apply=args.apply, test_home=args.home is not None,
                manifest={"files": dict(manifest.get("files", {})),
                          "keys_added": manifest.get("keys_added", {}),
                          "keys_replaced": manifest.get("keys_replaced", {}),
                          "hook_commands": manifest.get("hook_commands", {}),
                          "scheduled_task": manifest.get("scheduled_task")})
    for ln in cfg_lines:
        plan.warn("note", paths.config, ln)
    plan.lines.append("config")
    if cfg_note[0] == "write":
        data = dumps(cfg)
        plan.say("write", paths.config, cfg_note[1])

        def run():
            paths.config.parent.mkdir(parents=True, exist_ok=True)
            paths.config.write_bytes(data)
        plan.steps.append(run)
    else:
        plan.say("reuse", paths.config)

    comms = bool(cfg.get("agent_comms_dir"))
    flags = {"VAULT": bool(cfg.get("vault_dir")), "AGENT_COMMS": comms}
    values = placeholders(cfg, paths)

    plan.lines.append("herdr")
    lay = source(plan, "herdr/layouts/board.json")
    if lay:
        plan_file(plan, paths.herdr / "layouts" / "board.json", lay.read_bytes())
    plan_mods(plan)
    plan_keys(plan, set(args.replace_key or []))

    plan.lines.append(f"board ({posix(cfg['board_dir'])})")
    plan_board(plan, values, flags)
    tools = source(plan, "board/tools")
    if tools:
        for f in sorted(tools.glob("*.py")):
            plan_file(plan, Path(cfg["board_dir"]) / "tools" / f.name, f.read_bytes())
    mgr = source(plan, "board/templates/manager")
    if mgr:
        for f in sorted(mgr.glob("*.md.tmpl")):
            if f.name == COMMS_TEMPLATE and not comms:
                continue
            text = render(f.read_text(encoding="utf-8"), values, flags, f"board/templates/manager/{f.name}")
            plan_file(plan, Path(cfg["board_dir"]) / "manager" / f.name[:-5], text.encode("utf-8"))
    plan_env(plan)
    plan_schedule(plan)

    plan.lines.append(f"claude ({posix(paths.claude)})")
    installed_hooks: set[str] = set()
    hooks = source(plan, "claude/hooks")
    if hooks:
        for f in sorted(hooks.glob("*.sh")):
            if f.name == COMMS_HOOK and not comms:
                continue
            installed_hooks.add(f.name)
            plan_file(plan, paths.claude / "hooks" / f.name, f.read_bytes())
    plan_settings(plan, values, flags, installed_hooks)
    plan_claude_md(plan, values, flags)

    plan_stale(plan)
    return plan


# ---------------------------------------------------------------- uninstall

HERDR_GENERATED = ["gpui-kit.d.ts", "jsconfig.json"]  # written into a mod folder by herdr-app check


def build_uninstall(args, paths: Paths) -> Plan:
    if not paths.manifest.is_file():
        raise InstallError(f"nothing to uninstall: {posix(paths.manifest)} missing")
    manifest = load_json(paths.manifest, "installed.json")
    plan = Plan(cfg={}, paths=paths, apply=args.apply, test_home=args.home is not None, manifest=manifest)
    plan.lines.append("kit files")
    removed: list[Path] = []
    for path, digest in manifest.get("files", {}).items():
        p = Path(path)
        cur = read_bytes(p)
        if cur is None:
            continue
        if sha(cur) == digest:
            plan.say("remove", p)
            removed.append(p)
        else:
            plan.warn("leave", p, "changed since the kit wrote it; delete it yourself")
    mods = paths.herdr / "mods"
    for d in sorted({p.parent for p in removed if p.parent.parent == mods}):
        for g in HERDR_GENERATED:
            if (d / g).is_file():
                plan.say("remove", d / g, "written by herdr-app check")
                removed.append(d / g)
    # folders the kit's files leave empty go too, never the shared roots
    roots = {paths.herdr, mods, paths.herdr / "layouts", paths.claude, paths.claude / "hooks",
             paths.claude / "agents", paths.home}

    def remove_files(removed=tuple(removed), roots=frozenset(roots)):
        for p in removed:
            p.unlink(missing_ok=True)
        for d in sorted({p.parent for p in removed}, key=lambda d: len(d.parts), reverse=True):
            while d not in roots and d.is_dir() and not any(d.iterdir()):
                d.rmdir()
                d = d.parent
    plan.steps.append(remove_files)

    keys = paths.herdr / "keys.json"
    if manifest.get("keys_added") and keys.is_file():
        raw = keys.read_bytes()
        doc = load_json(keys, "keys.json")
        before = manifest.get("keys_replaced", {})
        for ref, action in manifest["keys_added"].items():
            section, key = ref.split("/", 1)
            if doc.get(section, {}).get(key) != action:
                continue
            if ref in before:
                doc[section][key] = before[ref]
                plan.say("restore", f"{section} {key} -> {before[ref]}", "your binding before --replace-key")
            else:
                del doc[section][key]
                plan.say("del key", f"{section} {key}")
        keys_data = dumps(doc, crlf=b"\r\n" in raw)
        if keys_data != raw:
            plan.say("merge", keys, "kit shortcuts removed")
            plan.steps.append(lambda keys=keys, keys_data=keys_data: keys.write_bytes(keys_data))

    settings = paths.claude / "settings.json"
    if manifest.get("hook_commands") and settings.is_file():
        raw = settings.read_bytes()
        doc = load_json(settings, "settings.json")
        hooks = doc.get("hooks", {})
        for event, cmds in manifest["hook_commands"].items():
            groups = hooks.get(event, [])
            for g in groups:
                for h in g.get("hooks", []):
                    if h.get("command") in cmds:
                        plan.say("del hook", f"{event} {hook_script(h.get('command', '')) or h.get('command')}")
                g["hooks"] = [h for h in g.get("hooks", []) if h.get("command") not in cmds]
            if event in hooks:
                hooks[event] = [g for g in groups if g.get("hooks")]
                if not hooks[event]:
                    del hooks[event]
        if "hooks" in doc and not hooks:
            del doc["hooks"]
        settings_data = dumps(doc, crlf=b"\r\n" in raw)
        if not doc:
            plan.say("remove", settings, "only the kit's hook entries were in it")
            plan.steps.append(lambda settings=settings: settings.unlink())
        elif settings_data != raw:
            plan.say("merge", settings, "kit hook entries removed")
            plan.steps.append(lambda settings=settings, settings_data=settings_data:
                              settings.write_bytes(settings_data))

    md = paths.claude / "CLAUDE.md"
    if md.is_file():
        text = md.read_bytes().decode("utf-8-sig")
        s, e = text.find(SECTION_START), text.find(SECTION_END)
        if s != -1 and e > s:
            end = e + len(SECTION_END)
            while end < len(text) and text[end] in "\r\n":
                end += 1
            nl = "\r\n" if "\r\n" in text else "\n"
            head, tail = text[:s].rstrip("\r\n"), text[end:]
            new = head + (nl + (nl if tail else "") if head else "") + tail
            if not new.strip():
                plan.say("remove", md, "only the board section was in it")
                plan.steps.append(lambda md=md: md.unlink())
            else:
                plan.say("merge", md, "board section removed")
                plan.steps.append(lambda md=md, new=new: md.write_bytes(new.encode("utf-8")))

    task = manifest.get("scheduled_task")
    if task and not plan.test_home and os.name == "nt" and task_exists(task):
        plan.say("delete", f"scheduled task {task!r}")
        plan.steps.append(lambda task=task: subprocess.run(["schtasks", "/Delete", "/TN", task, "/F"], check=True,
                                                           capture_output=True))
    plan.say("remove", paths.manifest)
    plan.steps.append(lambda: paths.manifest.unlink())
    plan.lines.append("kept")
    plan.say("keep", paths.config, "your config; delete it yourself if you are done with the kit")
    plan.say("keep", "the board (tasks and backlog/config.yml)", "your data")
    plan.say("keep", "BACKLOG_CWD", "remove it yourself if wanted")
    return plan


# ---------------------------------------------------------------- run

def herdr_check(mods: list[Path], herdr_home: Path) -> list[str]:
    exe = shutil.which("herdr-app")
    if not exe:
        return ["herdr-app not on PATH: run  herdr-app check <mod folder>  for each mod yourself"]
    bad = []
    env = os.environ | {"HERDR_APP_HOME": str(herdr_home)}
    for m in mods:
        r = subprocess.run([exe, "check", str(m)], capture_output=True, text=True, env=env,
                           encoding="utf-8", errors="replace")
        print(f"  check    {posix(m)}: {'ok' if r.returncode == 0 else 'FAILED'}")
        if r.returncode != 0:
            bad.append(f"herdr-app check {posix(m)} failed: {(r.stdout + r.stderr).strip()[-300:]}")
    return bad


def write_manifest(plan: Plan) -> None:
    """Record the kit files as they are on disk: a file counts as the kit's only if it holds what the kit
    planned; a file skipped because it was changed keeps its earlier entry."""
    old = load_json(plan.paths.manifest, "installed.json") if plan.paths.manifest.is_file() else {}
    files = {}
    for path in sorted(plan.considered | set(old.get("files", {}))):
        cur = read_bytes(Path(path))
        if cur is None:
            continue
        if path in plan.new_files and sha(cur) == plan.new_files[path]:
            files[path] = plan.new_files[path]
        elif path in old.get("files", {}) and path not in plan.new_files and sha(cur) != old["files"][path]:
            files[path] = old["files"][path]
    new = {"version": MANIFEST_VERSION, "kit": posix(KIT), "files": files,
           "keys_added": plan.manifest.get("keys_added", {}),
           "keys_replaced": plan.manifest.get("keys_replaced", {}),
           "hook_commands": plan.manifest.get("hook_commands", {}),
           "scheduled_task": plan.manifest.get("scheduled_task")}
    if new != old:
        plan.paths.manifest.parent.mkdir(parents=True, exist_ok=True)
        plan.paths.manifest.write_bytes(dumps(new))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Install the agent board kit (dry run unless --apply).")
    ap.add_argument("--apply", action="store_true", help="write the changes (default: dry run)")
    ap.add_argument("--config", help="JSON file with the config values (used when ~/.agent-board/config.json is missing)")
    ap.add_argument("--replace-key", action="append", metavar="KEY", help="bind a kit shortcut although the key is taken")
    ap.add_argument("--uninstall", action="store_true", help="remove what the kit installed (dry run unless --apply)")
    ap.add_argument("--home", help="use this folder as the home folder (test profile)")
    ap.add_argument("--no-check", action="store_true", help="skip herdr-app check after --apply")
    args = ap.parse_args(argv)

    if sys.version_info < (3, 12):
        print(f"install.py needs Python 3.12 or newer (this is {sys.version.split()[0]})", file=sys.stderr)
        return 2
    home = Path(args.home).resolve() if args.home else Path.home()
    herdr = home / ".config" / "herdr-app"
    if not args.home and os.environ.get("HERDR_APP_HOME"):
        herdr = Path(os.environ["HERDR_APP_HOME"])
    state = home / ".agent-board"
    config = state / "config.json"
    if not args.home and os.environ.get("AGENT_BOARD_CONFIG"):
        config = Path(os.environ["AGENT_BOARD_CONFIG"])
    paths = Paths(home=home, herdr=herdr, claude=home / ".claude", state=state, config=config,
                  manifest=state / "installed.json")

    try:
        plan = build_uninstall(args, paths) if args.uninstall else build_plan(args, paths)
    except InstallError as e:
        print(f"install.py: {e}\nNothing was written.", file=sys.stderr)
        return 2 if isinstance(e, ConfigError) else 1
    except (KeyboardInterrupt, EOFError):
        print("\ninstall.py: stopped, nothing was written.", file=sys.stderr)
        return 2

    mode = "apply" if args.apply else "dry run"
    print(f"agent board kit {'uninstall' if args.uninstall else 'install'} ({mode}), home {posix(home)}")
    print("\n".join(ln if ln.startswith("  ") else f"\n{ln}" for ln in plan.lines))

    if args.apply:
        try:
            for step in plan.steps:
                step()
        except (OSError, subprocess.CalledProcessError, InstallError) as e:
            if not args.uninstall:
                write_manifest(plan)  # record what was written, so a re-run can finish the job
            print(f"\ninstall.py: stopped: {e}\nThe steps before it were done; fix the cause and re-run.",
                  file=sys.stderr)
            return 1
        if not args.uninstall:
            write_manifest(plan)
            if plan.mods and not args.no_check:
                print("\nherdr-app check")
                plan.attention += herdr_check(plan.mods, paths.herdr)

    print()
    if plan.attention:
        print("Needs attention:")
        for a in plan.attention:
            print(f"  - {a}")
    if not args.apply:
        print(f"Dry run: nothing written. {len(plan.steps)} change(s) planned; run again with --apply.")
    else:
        print(f"Done: {len(plan.steps)} change(s) made.")
    return 3 if plan.attention else 0


if __name__ == "__main__":
    sys.exit(main())
