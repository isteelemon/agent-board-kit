"""Install the agent board kit for the current user.

    python install.py --check              only look: which programs are there, which are missing and where to get them
    python install.py --get-backlog        download the Backlog.md program the kit was tested with
    python install.py                      dry run: show what would be written, merged or skipped (the first run asks
                                           its questions, then offers to install)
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
import base64
import hashlib
import io
import json
import os
import platform
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import tarfile
import urllib.request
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
# mods by other people (herdr/mods/<mod>/NOTICE): they read no board config, so they get no local.json
VENDORED_MODS = {"agent-usage", "file-editor"}
STATUSLINE = "mods/agent-usage/claude-statusline.mjs"
# Backlog.md as the kit was tested: npm package per platform and the sha512 the npm registry lists for it
BACKLOG_VERSION = "1.57.4"
BACKLOG_SHA512 = {
    "windows-x64": "t8g/hmweO92R2dZvtjxqsTSExkoFMQ8+Rbffnb6GBI7fWUZ5NO8HofMmKUCWQtiDVhuUtyyBRhAVs7A2VqUppQ==",
    "darwin-arm64": "roYON7NIWMLnVzxIMG8O7A9E5nx9Sk7VINQ2fdlNsOoYW2I9ykQfwvptWwSa7z5Q6odLSPZT77VXNRJkeq2gfg==",
    "darwin-x64": "/YeaB1WzsZYVJw/2FYvGtxkRf0bG16RSoNCO784Qv/cnp4DWssDuQYjey0HSPvrEsWcocQwDHrWg9P6JzXlYlg==",
    "linux-x64": "HngZXajSA83Fmzg32J+U18t1h/xcCkWur2x5g3HPlOHFATveXJFbpP2vXiP8lYvV/MGrfkzpxuI9+phFlhRTkg==",
    "linux-arm64": "nO865UkuU/pDlKA+e0Jj4dEnKps8zOHaZCS1sJe6YyTx41a0jSxU+URqiKSveDFLqgqFeTIDSCNBlTDWjVDgaw==",
}
PROJECT_COLORS = ["#5fd0c5", "#f08fc0", "#d8c66a", "#ef9a6a", "#9fb8d0", "#b5d16f"]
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


# ---------------------------------------------------------------- prerequisites

def backlog_default() -> Path:
    """Where --get-backlog puts the program, and where the questions look for it."""
    base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / "Programs" if os.name == "nt" \
        else Path.home() / ".local" / "share"
    return base / "backlog" / ("backlog.exe" if os.name == "nt" else "backlog")


def find_backlog() -> str | None:
    return shutil.which("backlog") or (str(backlog_default()) if backlog_default().is_file() else None)


def find_obsidian() -> str | None:
    local = Path(os.environ.get("LOCALAPPDATA") or "-")
    for p in (local / "Programs/Obsidian/Obsidian.exe", local / "Obsidian/Obsidian.exe",
              Path(os.environ.get("ProgramFiles") or "-") / "Obsidian/Obsidian.exe", Path("/Applications/Obsidian.app")):
        if p.exists():
            return str(p)
    return shutil.which("obsidian")


def version_of(exe: str) -> str:
    try:
        r = subprocess.run([exe, "--version"], capture_output=True, text=True, encoding="utf-8", errors="replace",
                           timeout=20)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    m = re.search(r"\d+(?:\.\d+)+", r.stdout + r.stderr)
    return m.group(0) if m else ""


def prerequisites(backlog_exe: str | None = None) -> tuple[list[str], list[str]]:
    """-> (one line per program, the required ones that are missing)"""
    win = os.name == "nt"
    if backlog_exe and not (Path(backlog_exe).is_file() or shutil.which(backlog_exe)):
        backlog_exe = None
    rows = [  # name, where it is, required, where to get it
        ("herdr-app", shutil.which("herdr-app"), True, "https://herdr.dev/download/"),
        ("hc", shutil.which("hc"), True, "comes with herdr-app, else https://herdr.dev/core/"),
        ("Claude Code", shutil.which("claude"), True, "https://docs.claude.com/en/docs/claude-code/setup"),
        ("Git", shutil.which("git"), True, "winget install Git.Git" if win else "https://git-scm.com/downloads"),
        ("Backlog.md", backlog_exe or find_backlog(), True, "python install.py --get-backlog"),
        ("Node.js", shutil.which("node"), False, "the Agent usage page needs it (18 or newer): "
         + ("winget install OpenJS.NodeJS.LTS" if win else "https://nodejs.org")),
        ("Obsidian", find_obsidian(), False, "for the vault: "
         + ("winget install Obsidian.Obsidian" if win else "https://obsidian.md")),
    ]
    lines, missing = [f"  ok       Python {sys.version.split()[0]}"], []
    for name, exe, required, how in rows:
        if exe:
            lines.append(f"  ok       {name} {'' if name == 'Obsidian' else version_of(exe)}".rstrip())
        else:
            lines.append(f"  {'MISSING' if required else 'optional':<8} {name}  ({how})")
            if required:
                missing.append(f"{name} is missing: {how}")
    return lines, missing


def get_backlog() -> int:
    """Download Backlog.md from the npm registry, compare its sha512 with the one above, unpack the program."""
    system = {"Windows": "windows", "Darwin": "darwin", "Linux": "linux"}.get(platform.system(), "")
    arch = "arm64" if platform.machine().lower() in ("arm64", "aarch64") else "x64"
    plat = "windows-x64" if system == "windows" else f"{system}-{arch}"
    target = backlog_default()
    if plat not in BACKLOG_SHA512:
        print(f"install.py: no Backlog.md build known for {plat}; see https://github.com/MrLesk/Backlog.md", file=sys.stderr)
        return 1
    if target.is_file():
        print(f"{posix(target)} is already there (version {version_of(str(target)) or 'unknown'}); nothing downloaded.")
        return 0
    url = f"https://registry.npmjs.org/backlog.md-{plat}/-/backlog.md-{plat}-{BACKLOG_VERSION}.tgz"
    print(f"downloading {url}")
    try:
        with urllib.request.urlopen(url, timeout=120) as r:
            data = r.read()
        if base64.b64encode(hashlib.sha512(data).digest()).decode() != BACKLOG_SHA512[plat]:
            print("install.py: the download does not match the expected checksum; nothing was written.", file=sys.stderr)
            return 1
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as t:
            member = next(m for m in t.getmembers() if m.isfile() and Path(m.name).name in ("backlog.exe", "backlog"))
            program = t.extractfile(member).read()
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(program)
        target.chmod(0o755)
    except (OSError, tarfile.TarError, StopIteration) as e:
        print(f"install.py: Backlog.md could not be installed: {e}\nBy hand: unpack {url} and put package/{target.name} "
              f"into {posix(target.parent)}", file=sys.stderr)
        return 1
    print(f"wrote {posix(target)} (version {version_of(str(target)) or 'unknown'}). The installer finds it there.\n"
          f"To type `backlog` in any terminal, add {posix(target.parent)} to your PATH.")
    return 0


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
    print("\nThe clients or projects you work on. Each gets a theme on the board and a folder in a new vault.")
    projects = [p.strip() for p in ask("Clients or projects, separated by commas (empty = add them later)", "").split(",")
                if p.strip()]
    print("\nFolders. The board is a new folder of its own, not one of your repos.")
    board = ask("Board folder (Backlog.md board, BACKLOG_CWD)", posix(home / "agent-board"))
    repos = ask("Folder that holds your git repos (new agents start there)", posix(home / "git"))
    wt = ask("Folder for agents' git worktrees", posix(Path(repos) / "wt"))
    print("\nObsidian vault: notes with the context and decisions behind the cards. A folder that does not exist yet or is\n"
          "empty gets a small starter vault; an existing vault only gets the board's mirror folder.")
    vault = ask("Obsidian vault folder (none = no vault)", posix(home / "vault"))
    print("\nPrograms.")
    py = ask("Python 3.12 for hooks and tools", posix(sys.executable))
    found = find_backlog()
    bl = ask("Backlog.md program", posix(found or backlog_default()))
    print("\nAgent_Comms lets agents of different people write to each other through a shared folder.")
    comms = ask("Shared Agent_Comms folder (empty = off)", "")
    cfg = {"owner_name": name, "owner_short": short, "projects": projects, "board_dir": board, "worktree_root": wt,
           "agent_default_folder": posix(repos), "python": py, "backlog_exe": bl,
           "vault_dir": None if vault.lower() in ("none", "no", "-") else vault, "agent_comms_dir": comms or None}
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
        "BROWSER_PORT": cfg["browser_port"],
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
    asked: bool = False  # the config comes from questions answered in this run

    def say(self, verb: str, target, note: str = "") -> None:
        self.lines.append(f"  {verb:<8} {posix(target) if isinstance(target, Path) else target}"
                          + (f"  ({note})" if note else ""))

    def warn(self, verb: str, target, note: str) -> None:
        self.say(verb, target, note)
        self.attention.append(f"{posix(target) if isinstance(target, Path) else target}: {note}")


def owned(plan: Plan, target: Path, current: bytes) -> bool:
    """The file is the kit's: written by an earlier install and unchanged since."""
    return plan.manifest.get("files", {}).get(posix(target)) == sha(current)


def kept_by_owner(plan: Plan, target: Path) -> bool:
    """The owner keeps this file on purpose (config key owner_kept_files: path endings such as
    "manager/MANAGER.md"): an existing copy is left alone and not reported as needing attention."""
    t = posix(target)
    return any(t == posix(k) or t.endswith("/" + posix(k).lstrip("/"))
               for k in plan.cfg.get("owner_kept_files") or [])


def plan_file(plan: Plan, target: Path, data: bytes) -> None:
    plan.considered.add(posix(target))
    current = read_bytes(target)
    if current == data:
        if posix(target) in plan.manifest.get("files", {}):
            plan.say("same", target)
            plan.new_files[posix(target)] = sha(data)
        else:
            # identical, but not written by the kit: the user's own, so not recorded (--uninstall leaves it)
            plan.say("same", target, "already there, not written by the kit; left as yours")
        return
    if current is not None and kept_by_owner(plan, target):
        plan.say("keep", target, "yours (owner_kept_files)")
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
        atomic_write(target, data)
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
        if mod.name not in VENDORED_MODS:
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
    plan.steps.append(lambda: atomic_write(target, data))


def hook_script(cmd: str) -> str | None:
    m = re.search(r"([A-Za-z0-9_.-]+\.(?:sh|py))", cmd)
    return m.group(1) if m else None


def status_line(plan: Plan, doc: dict) -> None:
    """Claude Code hands its usage limits only to the status line command, so the Agent usage page needs one. Added
    when there is none; another one stays (RECIPE.md says how to have both). A file that already holds the kit's
    exact command is only taken over as the kit's if the install record already says so (TASK-165, as plan_file
    does for a pre-existing identical file): otherwise it is left as the owner's and not claimed back by
    --uninstall."""
    script = plan.paths.herdr / STATUSLINE
    cmd = f'node "{posix(script)}"'
    prev = plan.manifest.get("status_line")
    plan.manifest["status_line"] = None
    cur = doc.get("statusLine")
    if cur and cur.get("command") not in (cmd, prev):
        plan.say("keep", "statusLine", "you have your own; RECIPE.md, section Agent usage, says how to have both")
        return
    if not shutil.which("node"):
        if cur and prev:
            plan.manifest["status_line"] = prev
        plan.say("leave", "statusLine", "needs Node.js; install it and re-run for Claude's limits on the usage page")
        return
    if cur and cur.get("command") == cmd:
        if prev == cmd:
            plan.manifest["status_line"] = cmd
        else:
            plan.say("same", "statusLine", "already there, not written by the kit; left as yours")
        return
    doc["statusLine"] = {"type": "command", "command": cmd}
    plan.say("add", "statusLine", "passes Claude's usage limits to the Agent usage page")
    plan.manifest["status_line"] = cmd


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
                    if cmd in prev.get(event, []):  # only a hook the install record holds is the kit's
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
    status_line(plan, doc)
    if json.dumps(doc, sort_keys=True) == before:
        plan.say("same", target)
        return
    data = dumps(doc, crlf=raw is not None and b"\r\n" in raw)
    plan.say("merge" if raw is not None else "write", target)

    def run():
        target.parent.mkdir(parents=True, exist_ok=True)
        atomic_write(target, data)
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


def theme_key(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def plan_themes(plan: Plan) -> None:
    """The board's first themes.json: the starter themes plus one per client or project. The owner's file from then on."""
    target = Path(plan.cfg["board_dir"]) / "themes.json"
    if target.is_file():
        plan.say("keep", target, "your themes")
        return
    src = source(plan, "board/templates/themes.json.tmpl")
    if not src:
        return
    themes = load_json(src, "themes.json.tmpl")["themes"]
    for i, name in enumerate(plan.cfg.get("projects") or []):
        key = theme_key(name)
        if key and key not in {t["key"] for t in themes}:
            themes.insert(1 + i, {"key": key, "title": name, "color": PROJECT_COLORS[i % len(PROJECT_COLORS)]})
    plan.say("write", target, "starter themes: " + ", ".join(t["title"] for t in themes) + "; yours to edit")

    def run(data=dumps({"themes": themes})):
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    plan.steps.append(run)


def folder_name(name: str) -> str:
    return " ".join(re.sub(r'[\\/:*?"<>|#^\[\]]', " ", name).split()).strip(" .")


def plan_vault(plan: Plan, values: dict, flags: dict) -> None:
    """A starter for a new or empty vault (Obsidian itself puts one welcome note into a new one). Notes are the owner's:
    written once, never updated, never removed; an existing vault is left alone."""
    if not plan.cfg.get("vault_dir"):
        return
    vault = Path(plan.cfg["vault_dir"])
    mirror = vault / (plan.cfg["vault_backlog_folder"] or "Backlog")
    notes = [p for p in vault.rglob("*.md") if mirror not in p.parents] if vault.is_dir() else []
    if len(notes) > 1:
        plan.say("keep", vault, "existing vault; only the board's mirror folder is added")
        return
    src = source(plan, "board/templates/vault")
    if not src:
        return
    projects = [n for n in map(folder_name, plan.cfg.get("projects") or []) if n]
    values = values | {"PROJECT_LINKS": (": " + ", ".join(f"[[{n}]]" for n in projects)) if projects else ""}
    files: dict[Path, bytes] = {}
    for f in sorted(src.rglob("*.md*")):
        rel = f.relative_to(src)
        if rel.name == "project-note.md.tmpl":
            for n in projects:
                text = render(f.read_text(encoding="utf-8"), values | {"PROJECT_NAME": n}, flags, rel.name)
                files[vault / "Projects" / n / f"{n}.md"] = text.encode("utf-8")
        elif f.suffix == ".tmpl":
            files[vault / rel.with_suffix("")] = render(f.read_text(encoding="utf-8"), values, flags, rel.name).encode("utf-8")
        else:
            files[vault / rel] = f.read_bytes()  # an Obsidian template: its {{title}} is Obsidian's
    files = {p: d for p, d in files.items() if not p.exists()}
    plan.say("write", vault, f"starter vault, {len(files)} notes; yours to edit")

    def run():
        for d in ("Projects", "Decisions", "Processes"):
            (vault / d).mkdir(parents=True, exist_ok=True)
        for p, d in files.items():
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(d)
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


def task_allows_battery(name: str) -> bool | None:
    """Whether the scheduled task's settings already allow a run on battery; None if that can't be told (the
    PowerShell call failed or its JSON didn't parse), so the caller neither claims 'same' nor overwrites
    blindly. schtasks /XML is not used here: piped through subprocess it comes back mangled by the console
    code page although it declares UTF-16 (the declared and the actual encoding disagree)."""
    cmd = ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
           f"(Get-ScheduledTask -TaskName '{name}').Settings "
           "| Select-Object DisallowStartIfOnBatteries, StopIfGoingOnBatteries | ConvertTo-Json -Compress"]
    r = subprocess.run(cmd, capture_output=True)
    try:
        settings = json.loads(r.stdout.decode("utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError):
        return None
    if not isinstance(settings, dict) or "DisallowStartIfOnBatteries" not in settings:
        return None
    return settings["DisallowStartIfOnBatteries"] is False and settings["StopIfGoingOnBatteries"] is False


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
        plan.manifest["scheduled_task"] = SCHEDULED_TASK
        allows_battery = task_allows_battery(SCHEDULED_TASK)
        if allows_battery:
            plan.say("same", f"scheduled task {SCHEDULED_TASK!r}")
            return
        # a previous --apply that created the task but failed on the powershell step (or any other way the
        # settings ended up wrong) leaves a task a re-run never fixes otherwise: it exists, so "same" skipped
        # the check that only ran at creation. Re-apply the power settings here too, every run.
        note = "battery settings unknown, re-applying" if allows_battery is None else "allow on battery"
        plan.say("fix", f"scheduled task {SCHEDULED_TASK!r}", note)
        plan.steps.append(lambda: subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                                                  ALLOW_ON_BATTERY.format(name=SCHEDULED_TASK)],
                                                 check=True, capture_output=True))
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
    manifest = load_record(paths)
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
                          "status_line": manifest.get("status_line"),
                          "scheduled_task": manifest.get("scheduled_task")})
    plan.asked = cfg_note[1] == "from your answers"
    for ln in cfg_lines:
        plan.warn("note", paths.config, ln)
    plan.lines.append("config")
    if cfg_note[0] == "write":
        data = dumps(cfg)
        plan.say("write", paths.config, cfg_note[1])

        def run():
            paths.config.parent.mkdir(parents=True, exist_ok=True)
            atomic_write(paths.config, data)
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
    plan_themes(plan)
    plan_vault(plan, values, flags)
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
    if not paths.manifest.is_file() and not journal_path(paths).is_file():
        raise InstallError(f"nothing to uninstall: {posix(paths.manifest)} missing")
    manifest = load_record(paths)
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
                if not doc[section]:
                    del doc[section]
        keys_data = dumps(doc, crlf=b"\r\n" in raw)
        if keys_data != raw:
            plan.say("merge", keys, "kit shortcuts removed")
            plan.steps.append(lambda keys=keys, keys_data=keys_data: keys.write_bytes(keys_data))

    settings = paths.claude / "settings.json"
    if (manifest.get("hook_commands") or manifest.get("status_line")) and settings.is_file():
        raw = settings.read_bytes()
        doc = load_json(settings, "settings.json")
        hooks = doc.get("hooks", {})
        if manifest.get("status_line") and (doc.get("statusLine") or {}).get("command") == manifest["status_line"]:
            del doc["statusLine"]
            plan.say("del", "statusLine")
        for event, cmds in manifest.get("hook_commands", {}).items():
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
            plan.say("remove", settings, "only the kit's entries were in it")
            plan.steps.append(lambda settings=settings: settings.unlink())
        elif settings_data != raw:
            plan.say("merge", settings, "kit entries removed")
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
    plan.steps.append(lambda: paths.manifest.unlink(missing_ok=True))
    plan.steps.append(lambda: journal_path(paths).unlink(missing_ok=True))
    plan.lines.append("kept")
    plan.say("keep", paths.config, "your config; delete it yourself if you are done with the kit")
    plan.say("keep", "the board (tasks, themes.json, backlog/config.yml) and the vault", "your data")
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


def atomic_write(target: Path, data: bytes) -> None:
    """Publish complete bytes, leaving the previous file intact if the process stops during the write."""
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=target.parent, prefix=target.name + ".", delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, target)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def journal_path(paths: Paths) -> Path:
    return paths.manifest.with_name("install-pending.json")


def reconcile_record(paths: Paths, old: dict, planned: dict, new_files: dict, test_home: bool = True) -> dict:
    """Use the write-ahead candidates only when disk confirms them; never claim matching owner files."""
    files = {}
    for path in sorted(set(new_files) | set(old.get("files", {}))):
        cur = read_bytes(Path(path))
        if cur is None:
            continue
        if path in new_files and sha(cur) in (new_files[path], old.get("files", {}).get(path)):
            files[path] = sha(cur)
        elif path in old.get("files", {}):
            # Includes stale files whose removal has not run, and owner-modified files (old hash only).
            files[path] = old["files"][path]

    keys_path = paths.herdr / "keys.json"
    keys = load_json(keys_path, "keys.json") if keys_path.is_file() else {}
    added, replaced = {}, {}
    # Prefer the planned binding, but keep old ownership until its update/removal is on disk.
    for candidate in (old, planned):
        for ref, action in candidate.get("keys_added", {}).items():
            section, key = ref.split("/", 1)
            if keys.get(section, {}).get(key) == action:
                added[ref] = action
                replaced.pop(ref, None)
                if ref in candidate.get("keys_replaced", {}):
                    replaced[ref] = candidate["keys_replaced"][ref]
    settings_path = paths.claude / "settings.json"
    settings = load_json(settings_path, "settings.json") if settings_path.is_file() else {}
    hooks = {}
    for candidate in (old, planned):
        for event, commands in candidate.get("hook_commands", {}).items():
            present = {h.get("command") for g in settings.get("hooks", {}).get(event, [])
                       for h in g.get("hooks", [])}
            for command in commands:
                if command in present and command not in hooks.get(event, []):
                    hooks.setdefault(event, []).append(command)
    status = (settings.get("statusLine") or {}).get("command")
    status = status if status and status in (old.get("status_line"), planned.get("status_line")) else None
    scheduled = old.get("scheduled_task")
    if not test_home and os.name == "nt":
        candidate = planned.get("scheduled_task") or scheduled
        scheduled = candidate if candidate and task_exists(candidate) else None
    return {"version": MANIFEST_VERSION, "kit": posix(KIT), "files": files,
            "keys_added": added, "keys_replaced": replaced, "hook_commands": hooks,
            "status_line": status, "scheduled_task": scheduled}


def load_record(paths: Paths) -> dict:
    pending = journal_path(paths)
    if pending.is_file():
        journal = load_json(pending, "install-pending.json")
        return reconcile_record(paths, journal["old"], journal["planned"], journal["new_files"],
                                journal.get("test_home", True))
    return load_json(paths.manifest, "installed.json") if paths.manifest.is_file() else {}


def begin_apply(plan: Plan) -> None:
    """Durably save candidates before any step: a hard kill cannot run a finally block."""
    atomic_write(journal_path(plan.paths), dumps({"old": load_record(plan.paths),
                                                "planned": plan.manifest, "new_files": plan.new_files,
                                                "test_home": plan.test_home}))


def write_manifest(plan: Plan) -> None:
    old = load_record(plan.paths)
    new = reconcile_record(plan.paths, old, plan.manifest, plan.new_files, plan.test_home)
    if new != old:
        atomic_write(plan.paths.manifest, dumps(new))
    elif not plan.paths.manifest.is_file() or journal_path(plan.paths).is_file():
        atomic_write(plan.paths.manifest, dumps(new))
    journal_path(plan.paths).unlink(missing_ok=True)


NEXT_STEPS = """
Next steps (README.md, "First day"):
  1. Open a new terminal and start herdr-app.
  2. herdr-app do layout.switch --name board
  3. herdr-app do tab.new --name "Agent usage" --mod agent-usage        (optional page with limits and tokens)
  4. On the board: + Agent, once as Manager, once as Reviewer, once or more as Pool."""


OPENCODE_NOTICE = """
IMPORTANT - OpenCode / b.chat Sonnet caching (observed 2026-12-17, OpenCode 2.5.1)
  Sonnet through b.chat reported zero cache reads/writes, repeatedly charging the full context.
  Do NOT enable compatibility.cacheFormat = anthropic as a workaround: in our tests caching
  returned but system instructions disappeared (skills, AGENTS.md, memory and environment).
  The gateway cause is not confirmed. Missing instructions are a safety issue, not just a cost issue.
  For now, set model bchat/gpt-6.1-sol in your OpenCode config instead of Sonnet: + Agent > OpenCode
  starts plain opencode (2.5.1 has no --model flag for its interactive mode).
  Configure/connect your own bchat provider and verify BOTH cache reads and intact instructions
  before enabling pool pickup. The kit does not install credentials or change OpenCode config.
  Existing sessions are not switched by this installer. Claude Code models/roles are unchanged.
  A vertex_ai budget was exhausted in testing; its owner, shared scope and reset are unknown.
  Ask your gateway admin about budgets and safe server-side caching. See README.md for details.
"""


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Install the agent board kit (dry run unless --apply).")
    ap.add_argument("--apply", action="store_true", help="write the changes (default: dry run)")
    ap.add_argument("--check", action="store_true", help="only check the programs the kit needs")
    ap.add_argument("--get-backlog", action="store_true", help=f"download Backlog.md {BACKLOG_VERSION}")
    ap.add_argument("--config", help="JSON file with the config values (used when ~/.agent-board/config.json is missing)")
    ap.add_argument("--replace-key", action="append", metavar="KEY", help="bind a kit shortcut although the key is taken")
    ap.add_argument("--uninstall", action="store_true", help="remove what the kit installed (dry run unless --apply)")
    ap.add_argument("--home", help="use this folder as the home folder (test profile)")
    ap.add_argument("--no-check", action="store_true", help="skip herdr-app check after --apply")
    args = ap.parse_args(argv)

    if sys.version_info < (3, 12):
        print(f"install.py needs Python 3.12 or newer (this is {sys.version.split()[0]})", file=sys.stderr)
        return 2
    if args.get_backlog:
        return get_backlog()
    if not args.uninstall:
        print(OPENCODE_NOTICE)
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

    missing: list[str] = []
    if not args.uninstall:
        saved = args.config if args.config and not config.is_file() else config
        try:
            exe = json.loads(Path(saved).read_text(encoding="utf-8-sig")).get("backlog_exe")
        except (OSError, ValueError, AttributeError):
            exe = None  # no config yet, or a broken one: build_plan reports that
        lines, missing = prerequisites(exe)
        print("programs\n" + "\n".join(lines) + "\n")
        if args.check:
            print("Missing: install these first, then run the check again in a new terminal." if missing
                  else "Everything required is there. Next: python install.py")
            return 3 if missing else 0

    first = not paths.manifest.is_file()
    try:
        plan = build_uninstall(args, paths) if args.uninstall else build_plan(args, paths)
    except InstallError as e:
        print(f"install.py: {e}\nNothing was written.", file=sys.stderr)
        return 2 if isinstance(e, ConfigError) else 1
    except (KeyboardInterrupt, EOFError):
        print("\ninstall.py: stopped, nothing was written.", file=sys.stderr)
        return 2

    plan.attention = missing + plan.attention
    mode = "apply" if args.apply else "dry run"
    print(f"agent board kit {'uninstall' if args.uninstall else 'install'} ({mode}), home {posix(home)}")
    print("\n".join(ln if ln.startswith("  ") else f"\n{ln}" for ln in plan.lines))

    if plan.asked and not args.apply:  # the questions were just answered: don't ask them all again for --apply
        if plan.attention:
            print("\nNeeds attention:\n" + "\n".join(f"  - {a}" for a in plan.attention))
        try:
            args.apply = input("\nNothing is written yet. Install this now? [y/N]: ").strip().lower() in ("y", "yes")
        except EOFError:
            pass

    if args.apply:
        try:
            if not args.uninstall:
                begin_apply(plan)
            for step in plan.steps:
                step()
        except (OSError, subprocess.CalledProcessError, InstallError) as e:
            print(f"\ninstall.py: stopped: {e}\nThe steps before it were done; fix the cause and re-run.",
                  file=sys.stderr)
            return 1
        finally:
            # Ctrl+C and handled failures checkpoint here. Hard termination recovers from the journal.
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
        hint = "--apply"
        if args.config and not paths.config.is_file() and not args.uninstall:
            hint += f" --config {shlex.quote(posix(args.config))}"
        print(f"Dry run: nothing written. {len(plan.steps)} change(s) planned; run again with {hint}.")
    else:
        print(f"Done: {len(plan.steps)} change(s) made.")
        if first and not args.uninstall:
            print(NEXT_STEPS)
    return 3 if plan.attention else 0


if __name__ == "__main__":
    sys.exit(main())
