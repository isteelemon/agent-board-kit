"""Claim a task from the "ready" column for one agent, so two agents never take the same task.

    python -I <board_dir>/tools/claim.py                     claim the next ready task for this terminal's agent
    python -I <board_dir>/tools/claim.py --task TASK-5       claim that task
    python -I <board_dir>/tools/claim.py --agent t7          claim for another agent (the herdr board does this)
    python -I <board_dir>/tools/claim.py --release TASK-5    give a task back: ready column, no assignee
    python -I <board_dir>/tools/claim.py --park TASK-5       park a Waiting task the caller holds: clear the
                                                               assignee, leave it in Waiting (TASK-94)
    python -I <board_dir>/tools/claim.py --peek              show what would be claimed, change nothing

The agent name defaults to the herdr terminal id ($HC_TERMINAL_ID, e.g. t10) and is stored as the assignee @t10.
Next task: first by theme (<board_dir>/themes.json, rule in the taskboard's themes.js and its twin here; a card
without a theme comes first), inside a theme sent-back tasks (label rework) first, then highest priority, then board order (ordinal), then lowest id
(sub-task ids by their numeric parts: TASK-13 < TASK-13.1 < TASK-13.2 < TASK-14).
Only tasks whose dependencies are done (isReady) and that nobody holds count. Story cards (label jira) are never
handed out, not even from the ready column; a story's own status does not block its sub-tasks. A lock file around
pick-and-edit makes the claim atomic.
An agent holding In Progress or Waiting work cannot claim another task, including by --task. Finish/release
In Progress work or summarize and park all Waiting cards first; the hold check shares the claim/park lock.

Model and effort (docs/CONTRACT.md, section 13): the task labels model-<m> / effort-<e> beat the agent's herdr
terminal labels model=<m> / effort=<e>; without either the model is sonnet and the effort Claude's default. At most
one pool worker runs on Opus (In Progress tasks labelled run-opus; the reviewer and the manager don't count): while
that slot is taken a model-opus task waits and an agent whose own label says opus gets sonnet. A self-claim (the
agent is this terminal, $HC_TERMINAL_ID) can't change its own model, so it skips tasks whose model differs from the
terminal label model_now (missing: the agent's model= label, else sonnet). After a claim the second line reads
"model=<m> effort=<e>" and the task gets the label run-<m>; --release takes it off again.
An agent whose terminal runs another app than Claude Code (hc get status.app, e.g. opencode; TASK-91) runs its own
model: none of the model rules apply to it (no cap, no self-claim check, no run-* label), the second line reads
"app=<app> (own model)" and the board only sends it the prompt.

Release (TASK-83): --release also adds the label released-<agent>. The next-task pick never gives a task back to an
agent that released it (otherwise the board's auto hand-out hands it straight back and the agent releases it again,
in a loop); another agent may take it, and --task still claims it for anyone (a hand-out by name). Moving the card
to the ready column on the herdr board clears the released-* labels.

Edit locks (TASK-21): --release and --park then run `<board_dir>/tools/herdr/modlock.py sweep` (when that file
exists), which drops the herdr edit locks of every task that is no longer In Progress. Best effort.

Park (TASK-94, vault decision "Waiting limit for board workers", rule 7): --park TASK-5 clears the assignee of a
Waiting task the caller holds and appends a note; the task stays in Waiting (not Ready for Agent: Finn still has to
answer it), under the same board lock as claim/release. It refuses (exit 3) a task that is not in Waiting or not held
by the caller. Afterwards the agent holds nothing, so the normal hand-out gives it the next free task. --park always
needs --agent (or $HC_TERMINAL_ID): it only parks the caller's own task.

Board, backlog exe and column names come from ~/.agent-board/config.json ($AGENT_BOARD_CONFIG overrides); herdr
labels are read with `hc get` (hc_exe in the config, else hc on PATH; without hc the labels count as unset).
Exit codes: 0 claimed (prints the task), 3 nothing to claim, 2 not configured, 1 error.
Stdlib only, Python 3.12. The theme and story rule (load_themes, theme_of, theme_rank, story_groups, is_story)
lives in theme_rule.py next to this file (TASK-89), shared with vault_sync.py: `-I` keeps a script's own folder
off sys.path, so it is added by hand before the import, the one exception to "stdlib only, no shared module" in
load_config() below.
"""
import argparse
import contextlib
import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import theme_rule  # noqa: E402 - needs sys.path set first (see module docstring)

DEFAULT_STATUSES = {"refine": "To Be Refined", "todo": "To Do", "ready": "Ready for Agent", "in_progress": "In Progress",
                    "agent_review": "Agent Review", "owner_review": None, "waiting": "Waiting", "done": "Done"}
PRIORITY = {"high": 0, "medium": 1, "low": 2}
STALE_LOCK_S = 60
WAIT_LOCK_S = 20
MODELS = ("sonnet", "opus", "haiku")
EFFORTS = ("low", "medium", "high")
DEFAULT_MODEL = "sonnet"
DEFAULT_EFFORT = "default"  # no --effort flag: Claude's own default
CAPPED_MODEL = "opus"  # at most OPUS_SLOTS pool workers run on it
OPUS_SLOTS = 1
CLAUDE_APP = "claude-code"  # hc get status.app of a Claude Code terminal; any other app runs its own model (TASK-91)
RUN_LABEL = "run-"  # run-<model>: the model claim.py handed the task out with (read by the cap count)
RELEASED_LABEL = "released-"  # released-<agent>: that agent gave the task back; the next-task pick skips it for them
NOT_POOL = ("reviewer", "manager")  # herdr label pickup=<role>; these agents don't take an Opus slot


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
                       "jira_base_url": None, "jira_project": None, "hc_exe": None}.items():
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
WAITING = CFG["statuses"]["waiting"]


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


def hc_exe() -> str | None:
    configured = CFG.get("hc_exe")
    if configured and Path(configured).is_file():
        return configured
    return shutil.which("hc")


_TERMINALS: dict[str, dict | None] = {}


def terminal(agent: str) -> dict | None:
    """Terminal <agent> as `hc get --json` reports it, or None when it can't be read (no hc, no such terminal)."""
    if agent not in _TERMINALS:
        exe, info = hc_exe(), None
        if exe:
            try:
                r = subprocess.run([exe, "get", "--json", agent], capture_output=True, text=True,
                                   encoding="utf-8", errors="replace", timeout=15)
                if r.returncode == 0:
                    info = json.loads(r.stdout)
            except (OSError, ValueError, subprocess.TimeoutExpired):
                info = None
        _TERMINALS[agent] = info if isinstance(info, dict) else None
    return _TERMINALS[agent]


def terminal_labels(agent: str) -> dict | None:
    """The herdr labels of terminal <agent>, or None when they can't be read."""
    info = terminal(agent)
    return None if info is None else (info.get("labels") or {})


def other_app(agent: str) -> str | None:
    """The agent app its terminal runs when that is not Claude Code (e.g. opencode), else None (Claude, a shell,
    unknown)."""
    app = str(((terminal(agent) or {}).get("status") or {}).get("app") or "").strip().lower()
    return app if app and app != CLAUDE_APP else None


def label_choice(labels: dict, key: str, allowed: tuple) -> str | None:
    value = str(labels.get(key) or "").strip().lower()
    return value if value in allowed else None


def task_choice(t: dict, prefix: str, allowed: tuple) -> str | None:
    """model-opus -> opus; the first valid one of the task's labels, None without one."""
    for label in t.get("labels") or []:
        label = str(label).strip().lower()
        if label.startswith(prefix) and label[len(prefix):] in allowed:
            return label[len(prefix):]
    return None


def is_pool(agent: str) -> bool:
    return label_choice(terminal_labels(agent) or {}, "pickup", NOT_POOL) is None


def opus_taken() -> bool:
    """The Opus slot count, from board state both hand-out paths see: In Progress tasks claim.py ran on Opus."""
    tasks = json.loads(backlog("task", "list", "-s", WORKING, "--json")).get("tasks", [])
    running = [t for t in tasks if not t.get("archived") and f"{RUN_LABEL}{CAPPED_MODEL}" in
               [str(label).lower() for label in (t.get("labels") or [])]]
    holders = [str((t.get("assignees") or [""])[0]).lstrip("@") for t in running]
    return sum(1 for h in holders if not h or is_pool(h)) >= OPUS_SLOTS


class Agent:
    """The claiming agent's model labels and whether the cap and the self-claim rule apply to it."""

    def __init__(self, name: str, self_claim: bool):
        labels = terminal_labels(name) if name else {}  # --peek outside herdr: no agent, no labels
        if labels is None:
            print(f"claim: herdr labels of @{name} not readable (hc missing or no such terminal); "
                  f"model and effort from the task or the defaults", file=sys.stderr)
        labels = labels or {}
        self.name, self.self_claim = name, self_claim
        self.model = label_choice(labels, "model", MODELS)
        self.effort = label_choice(labels, "effort", EFFORTS)
        self.model_now = label_choice(labels, "model_now", MODELS) or self.model or DEFAULT_MODEL
        self.pool = label_choice(labels, "pickup", NOT_POOL) is None
        self.app = other_app(name) if name else None  # not Claude Code: own model, no model rules (TASK-91)


def resolve(t: dict, agent: Agent, slot_taken: bool) -> tuple[str | None, str, str]:
    """-> (model, effort, reason). model None: the task can't go to this agent now (reason says why). An agent on
    another app gets (OWN_MODEL, "", ""): any task, its app picks the model."""
    if agent.app:
        return OWN_MODEL, "", ""
    override = task_choice(t, "model-", MODELS)
    model = override or agent.model or DEFAULT_MODEL
    effort = task_choice(t, "effort-", EFFORTS) or agent.effort or DEFAULT_EFFORT
    if model == CAPPED_MODEL and slot_taken and agent.pool:
        if override:
            return None, effort, f"waits for the {CAPPED_MODEL} slot (another pool worker runs on {CAPPED_MODEL})"
        model = DEFAULT_MODEL  # the agent's own label said opus: this task runs on sonnet
    if agent.self_claim and model != agent.model_now:
        return None, effort, f"runs on {model}, this agent runs on {agent.model_now} (the board hands it out)"
    return model, effort, ""


def task_number(t: dict) -> tuple:
    """Numeric parts of the id for the tie-break: TASK-13 -> (13,), TASK-13.1 -> (13, 1). Unparsable ids last."""
    parts = str(t["id"]).split("-")[-1].split(".")
    return tuple(int(x) for x in parts) if all(x.isdigit() for x in parts) else (float("inf"),)


def released_by(t: dict, agent: str) -> bool:
    """True when <agent> gave this task back (label released-<agent>)."""
    return bool(agent) and f"{RELEASED_LABEL}{agent}".lower() in [str(lab).lower() for lab in (t.get("labels") or [])]


# The grouping and theme rule (is_story, story_groups, load_themes, theme_of, theme_rank) lives in theme_rule.py
# (TASK-89), shared with vault_sync.py; both are the Python twin of herdr/mods/taskboard/stories.js and
# themes.js (TASK-79/80), tested against tests/theme-cases.json.
is_story = theme_rule.is_story
story_groups = theme_rule.story_groups
load_themes = theme_rule.load_themes
theme_of = theme_rule.theme_of
theme_rank = theme_rule.theme_rank


def ready_tasks() -> list[dict]:
    tasks = json.loads(backlog("task", "list", "-s", READY, "--json")).get("tasks", [])
    themes = load_themes(BOARD)
    groups = story_groups({t["id"]: t for t in json.loads(backlog("task", "list", "--json")).get("tasks", [])}) if themes else {}
    free = [t for t in tasks if not t.get("archived") and t.get("isReady", True) and not t.get("assignees")
            and not is_story(t)]  # the parent's status is not looked at: a Waiting story never blocks a sub-task
    return sorted(free, key=lambda t: (theme_rank(theme_of(t, themes, groups), themes),  # theme order, Unsorted first
                                       "rework" not in (t.get("labels") or []),  # sent back from review: first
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


OWN_MODEL = "own"  # resolve() for an agent on another app than Claude Code


def run_line(agent: Agent, model: str, effort: str) -> str:
    return f"app={agent.app} (own model)" if agent.app else f"model={model} effort={effort}"


def run_labels_except(model: str | None) -> str:
    return ",".join(f"{RUN_LABEL}{m}" for m in MODELS if m != model)


def sweep_modlocks() -> None:
    """TASK-21: after a task leaves In Progress, drop the edit locks of tasks no longer In Progress. Only when the
    board has the optional tools/herdr/modlock.py; best effort, never fails the release or park."""
    script = BOARD / "tools" / "herdr" / "modlock.py"
    if not script.is_file():
        return
    try:
        r = subprocess.run([sys.executable, "-I", str(script), "sweep"], capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=90)
        out = r.stdout.strip()
        if out and "swept " in out:
            print(out)
    except (OSError, subprocess.SubprocessError):
        pass


def norm_id(task: str) -> str:
    task = task.strip().upper()
    return task if task.startswith("TASK-") else f"TASK-{task}"


def main() -> int:
    p = argparse.ArgumentParser(description=f"Claim a {READY} task")
    p.add_argument("--agent", default=os.environ.get("HC_TERMINAL_ID"), help="agent name (default: $HC_TERMINAL_ID)")
    p.add_argument("--task", help="claim this task instead of the next one")
    p.add_argument("--release", metavar="TASK", help=f"give the task back to {READY}")
    p.add_argument("--park", metavar="TASK",
                   help=f"clear the assignee of a {WAITING} task the caller holds; stays in {WAITING}")
    p.add_argument("--peek", action="store_true", help="show the next task and its model, change nothing")
    a = p.parse_args()

    if a.release:
        tid = norm_id(a.release)
        who = (a.agent or "").lstrip("@")
        mark = ["--add-label", f"{RELEASED_LABEL}{who}"] if who else []
        with Lock():
            backlog("task", "edit", tid, "-s", READY, "-a", "", "--remove-label", run_labels_except(None), *mark,
                    "--append-notes", f"Released back to {READY} by @{who or 'unknown'} on {datetime.now():%Y-%m-%d %H:%M}."
                                      + (f" Not handed back to @{who} automatically." if who else ""))
        print(f"{tid} is back in {READY}")
        sweep_modlocks()
        return 0

    if a.park:
        tid = norm_id(a.park)
        who = (a.agent or "").lstrip("@")
        if not who:
            print("claim: --park needs --agent or $HC_TERMINAL_ID (it only parks the caller's own task)",
                  file=sys.stderr)
            return 1
        with Lock():
            tasks = json.loads(backlog("task", "list", "--json")).get("tasks", [])
            t = next((x for x in tasks if x["id"].upper() == tid), None)
            holder = str((t.get("assignees") or [""])[0]).lstrip("@") if t else ""
            if not t or t.get("status") != WAITING or holder != who:
                status = t.get("status") if t else "not found"
                print(f"claim: {tid} is not a {WAITING} task held by @{who} "
                      f"(status: {status}, assignee: {holder or 'none'})", file=sys.stderr)
                return 3
            backlog("task", "edit", tid, "-a", "",
                    "--append-notes", f"Parked by @{who} on {datetime.now():%Y-%m-%d %H:%M}.")
        print(f"{tid} parked ({WAITING}, no assignee)")
        sweep_modlocks()
        return 0

    if not a.agent and not a.peek:
        print("claim: no agent name: pass --agent or run inside a herdr terminal ($HC_TERMINAL_ID)", file=sys.stderr)
        return 1
    name = (a.agent or "").lstrip("@")
    # self-claim: the agent claims for its own terminal, so nobody restarts it with another model afterwards
    agent = Agent(name, self_claim=bool(name) and name == (os.environ.get("HC_TERMINAL_ID") or "").lstrip("@"))

    with (contextlib.nullcontext() if a.peek else Lock()):
        # Both self-pickup and board hand-out obey the single-task hold, even with --task.
        # Run inside the same lock as claim/park so a second claim cannot slip between checks.
        if name:
            holding_tasks = json.loads(backlog("task", "list", "--json")).get("tasks", [])
            held = [f"{t['status']}: {t['id']}" for t in holding_tasks if not t.get("archived") and
                    t.get("status") in (WORKING, WAITING) and f"@{name}" in (t.get("assignees") or [])]
            if held:
                print(f"claim: @{name} still holds {', '.join(held)}; "
                      "finish/release In Progress work or summarize and --park Waiting work before another claim",
                      file=sys.stderr)
                return 3
        tasks = ready_tasks()
        slot_taken = opus_taken()
        if a.task:
            tid = norm_id(a.task)
            pick = next((t for t in tasks if t["id"].upper() == tid), None)
            if not pick:
                print(f"claim: {tid} is not free in {READY} (taken, blocked by dependencies, a story card, or another status)", file=sys.stderr)
                return 3
            model, effort, why = resolve(pick, agent, slot_taken)
            if not model:
                print(f"claim: {tid} {why}", file=sys.stderr)
                return 3
        else:
            if not tasks:
                print(f"nothing in {READY}")
                return 3
            pick, skipped = None, []
            for t in tasks:
                if released_by(t, name):
                    skipped.append(f"{t['id']} released by @{name} (another agent or a hand-out by name takes it)")
                    continue
                model, effort, why = resolve(t, agent, slot_taken)
                if model:
                    pick = t
                    break
                skipped.append(f"{t['id']} {why}")
            if not pick:
                print(f"nothing in {READY} for @{name or '?'}: " + "; ".join(skipped))
                return 3
        if a.peek:
            print(f"{pick['id']} {pick['title']}\n{run_line(agent, model, effort)}")
            return 0
        run = [] if agent.app else ["--add-label", f"{RUN_LABEL}{model}"]
        how = f"App: {agent.app}, own model." if agent.app else f"Model: {model}, effort: {effort}."
        backlog("task", "edit", pick["id"], "-s", WORKING, "-a", f"@{name}",
                "--remove-label", run_labels_except(None if agent.app else model), *run,
                "--append-notes", f"Picked up by @{name} (herdr terminal {name}) on {datetime.now():%Y-%m-%d %H:%M}. "
                                  + how)

    print(f"CLAIMED {pick['id']} for @{name}")
    print(f"{run_line(agent, model, effort)}\n")
    print(backlog("task", "view", pick["id"].lower(), "--plain"))
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # backlog's plain view uses ◒ and friends; cp1252 can't
    try:
        sys.exit(main())
    except RuntimeError as e:
        print(f"claim: {e}", file=sys.stderr)
        sys.exit(1)
